// `checkpoint.*`: copies of the working tree that Wake takes before it destroys work, so a
// discard can be undone. A checkpoint is a commit behind one private ref with a reflog, the way
// `refs/stash` works: git keeps the old ones for `gc.reflogExpireUnreachable` (30 days).
import { randomUUID } from 'node:crypto'
import { copyFile, lstat, rm, stat, utimes } from 'node:fs/promises'
import { join } from 'node:path'
import type { Checkpoint, CheckpointKind } from '../shared/model'
import type { RequestInput, RequestOutput } from '../shared/protocol'
import { insideRoot, removeInside, resolveCommit } from './diff'
import { failure, hostError, ok } from './failure'
import { EMPTY_TREE, type RepoContext } from './repo'
import { readOperation } from './status'

/** `refs/worktree/` is the one ref namespace that each linked worktree keeps for itself. */
export const CHECKPOINT_REF = 'refs/worktree/wake/checkpoints'

/** An untracked file above this size stays out of a checkpoint, unless the checkpoint is taken
 *  to protect that very file: hashing gigabytes on every agent turn would stall the panel. */
export const MAX_UNTRACKED_BYTES = 20 * 1024 * 1024

const LIST_LIMIT = 300
const FIELD = '\x1f'
const RECORD = '\x1e'
const LIST_FORMAT = ['%H', '%ct', '%P', '%B'].join('%x1f').concat('%x1e')

// `commit-tree` and the reflog need an identity, and a fresh machine may have none.
const IDENTITY = {
  GIT_AUTHOR_NAME: 'Wake',
  GIT_AUTHOR_EMAIL: 'wake@localhost',
  GIT_COMMITTER_NAME: 'Wake',
  GIT_COMMITTER_EMAIL: 'wake@localhost'
}

type Capture = {
  /** Points git at the temporary index that holds the working tree. */
  env: Record<string, string>
  tree: string
  /** Untracked files left out for their size. */
  skipped: number
}

export type CheckpointOptions = {
  kind: CheckpointKind
  label: string
  /** Paths that the caller is about to overwrite or delete. Each one that exists on disk is
   *  saved whatever its size, also when git ignores it, or the checkpoint fails. */
  include?: readonly string[]
  maxUntrackedBytes?: number
}

/**
 * Writes the whole working tree (tracked and untracked, never ignored files) as a tree object.
 * It works on a copy of the index, so the person's staging area and `git status` do not change.
 */
export async function captureWorkingTree<T>(
  ctx: RepoContext,
  options: Pick<CheckpointOptions, 'include' | 'maxUntrackedBytes'>,
  use: (capture: Capture) => Promise<T>
): Promise<T> {
  const index = join(ctx.gitDir, `wake-index-${randomUUID()}`)
  const env = { GIT_INDEX_FILE: index }
  try {
    await copyIndex(join(ctx.gitDir, 'index'), index)
    await ctx.git.read(['add', '-u'], { env })
    const untracked = (
      await ctx.git.read(['ls-files', '--others', '--exclude-standard', '-z'], { env })
    )
      .split('\0')
      // A trailing slash is a nested repository: git can only record it as a link.
      .filter((path) => path && !path.endsWith('/'))
    const { kept, skipped } = await withinSize(ctx, untracked, options)
    if (kept.length > 0) {
      await ctx.git.read(['add', '--pathspec-from-file=-', '--pathspec-file-nul'], {
        env,
        literalPaths: true,
        stdin: kept.map((path) => `${path}\0`).join('')
      })
    }
    if (options.include?.length) await protect(ctx, env, options.include)
    const tree = (await ctx.git.read(['write-tree'], { env })).trim()
    return await use({ env, tree, skipped })
  } finally {
    await rm(index, { force: true })
    await rm(`${index}.lock`, { force: true })
  }
}

/**
 * Copies git's index with its stat cache, so only files that changed are hashed again.
 * The copy keeps the time of the index: git trusts a file's stat data only when the file is older
 * than the index, so a newer copy would hide a change made in the same second as the last write.
 */
async function copyIndex(from: string, to: string): Promise<void> {
  const written = await stat(from).catch(() => null)
  // A repository without an index has nothing staged: git starts from an empty one.
  if (!written) return
  await copyFile(from, to)
  await utimes(to, written.atime, written.mtime)
}

/**
 * Makes sure that every path of `paths` that exists on disk is in the temporary index. An
 * ignored file goes in by force. A folder that the index holds nothing of (a nested repository)
 * cannot be saved: this throws, so the caller destroys nothing.
 */
async function protect(
  ctx: RepoContext,
  env: Record<string, string>,
  paths: readonly string[]
): Promise<void> {
  const held = new Set((await ctx.git.read(['ls-files', '-z', '--cached'], { env })).split('\0'))
  const forced: string[] = []
  for (const raw of paths) {
    const path = raw.replace(/\/+$/, '')
    if (held.has(path)) continue
    const stats = await lstat(join(ctx.root, path)).catch(() => null)
    if (!stats) continue
    if (stats.isDirectory()) {
      const prefix = `${path}/`
      let holdsPart = false
      for (const file of held) {
        if (file.startsWith(prefix)) {
          holdsPart = true
          break
        }
      }
      if (holdsPart) continue
      throw cannotSave(path)
    }
    forced.push(path)
  }
  if (forced.length === 0) return
  await ctx.git.read(['add', '-f', '--pathspec-from-file=-', '--pathspec-file-nul'], {
    env,
    literalPaths: true,
    stdin: forced.map((path) => `${path}\0`).join('')
  })
  const added = new Set((await ctx.git.read(['ls-files', '-z', '--cached'], { env })).split('\0'))
  const lost = forced.find((path) => !added.has(path))
  if (lost) throw cannotSave(lost)
}

function cannotSave(path: string): Error {
  return hostError(
    'action_failed',
    `Wake could not save ${path} in a checkpoint, so it changed nothing. A folder with its own repository cannot be saved: change it yourself.`
  )
}

async function withinSize(
  ctx: RepoContext,
  paths: readonly string[],
  options: Pick<CheckpointOptions, 'include' | 'maxUntrackedBytes'>
): Promise<{ kept: string[]; skipped: number }> {
  const limit = options.maxUntrackedBytes ?? MAX_UNTRACKED_BYTES
  const always = new Set(options.include ?? [])
  const kept: string[] = []
  let skipped = 0
  const BATCH = 256
  for (let start = 0; start < paths.length; start += BATCH) {
    const batch = paths.slice(start, start + BATCH)
    const sizes = await Promise.all(
      batch.map((path) =>
        always.has(path)
          ? 0
          : lstat(join(ctx.root, path)).then(
              (stats) => stats.size,
              () => null
            )
      )
    )
    batch.forEach((path, i) => {
      const size = sizes[i]
      if (size === null || size === undefined) return
      if (size > limit) skipped++
      else kept.push(path)
    })
  }
  return { kept, skipped }
}

async function revParse(ctx: RepoContext, rev: string): Promise<string | null> {
  const result = await ctx.git.run(['rev-parse', '--verify', '-q', rev], { readOnly: true })
  return result.exitCode === 0 ? result.stdout.trim() : null
}

function trailer(body: string, name: string): string | null {
  return new RegExp(`^Wake-${name}: (.*)$`, 'm').exec(body)?.[1] ?? null
}

const KINDS: readonly CheckpointKind[] = ['manual', 'discard', 'restore', 'operation', 'agent']

function parseCheckpoints(output: string): Checkpoint[] {
  const checkpoints: Checkpoint[] = []
  const seen = new Set<string>()
  for (const record of output.split(RECORD)) {
    const [id = '', date = '', parents = '', message = ''] = record.replace(/^\n/, '').split(FIELD)
    if (!id || seen.has(id)) continue
    seen.add(id)
    const kind = trailer(message, 'Kind') as CheckpointKind | null
    checkpoints.push({
      id,
      kind: kind && KINDS.includes(kind) ? kind : 'manual',
      label: message.split('\n', 1)[0] ?? '',
      createdAt: Number(date) * 1000,
      branch: trailer(message, 'Branch'),
      headSha: parents.split(' ')[0] || null,
      fileCount: Number(trailer(message, 'Files') ?? 0),
      skipped: Number(trailer(message, 'Skipped') ?? 0)
    })
  }
  return checkpoints
}

export async function listCheckpoints(ctx: RepoContext): Promise<Checkpoint[]> {
  const result = await ctx.git.run(
    ['log', '-g', `--format=${LIST_FORMAT}`, `-n${LIST_LIMIT}`, CHECKPOINT_REF],
    { readOnly: true }
  )
  return result.exitCode === 0 ? parseCheckpoints(result.stdout) : []
}

async function readCheckpoint(ctx: RepoContext, id: string): Promise<Checkpoint> {
  const output = await ctx.git.read(['log', '-1', `--format=${LIST_FORMAT}`, id], {
    readOnly: true
  })
  const [checkpoint] = parseCheckpoints(output)
  if (!checkpoint) throw hostError('action_failed', `Could not read checkpoint ${id}`)
  return checkpoint
}

async function save(
  ctx: RepoContext,
  capture: Capture,
  { kind, label }: Pick<CheckpointOptions, 'kind' | 'label'>
): Promise<Checkpoint> {
  const [head, latest] = await Promise.all([revParse(ctx, 'HEAD'), revParse(ctx, CHECKPOINT_REF)])
  if (latest) {
    const [tree, parent = ''] = (
      await ctx.git.read(['log', '-1', '--format=%T %P', latest], { readOnly: true })
    )
      .trim()
      .split(' ')
    if (tree === capture.tree && parent === (head ?? '')) return readCheckpoint(ctx, latest)
  }
  const [branch, changed] = await Promise.all([
    ctx.git.run(['symbolic-ref', '--short', '-q', 'HEAD'], { readOnly: true }),
    ctx.git.read(['diff-tree', '-r', '--name-only', '-z', head ?? EMPTY_TREE, capture.tree], {
      readOnly: true
    })
  ])
  const subject = label.replace(/\s+/g, ' ').trim() || 'Checkpoint'
  const message = [
    subject,
    '',
    `Wake-Kind: ${kind}`,
    ...(branch.exitCode === 0 ? [`Wake-Branch: ${branch.stdout.trim()}`] : []),
    `Wake-Files: ${changed.split('\0').filter(Boolean).length}`,
    `Wake-Skipped: ${capture.skipped}`,
    ''
  ].join('\n')
  const commit = (
    await ctx.git.read(
      ['commit-tree', capture.tree, ...(head ? ['-p', head] : []), '--no-gpg-sign'],
      { stdin: message, env: IDENTITY }
    )
  ).trim()
  await ctx.git.read(['update-ref', '--create-reflog', '-m', subject, CHECKPOINT_REF, commit], {
    env: IDENTITY
  })
  return readCheckpoint(ctx, commit)
}

/** Saves the working tree as it is now. Two checkpoints in a row of the same tree are one. */
export function createCheckpoint(
  ctx: RepoContext,
  options: CheckpointOptions
): Promise<Checkpoint> {
  return captureWorkingTree(ctx, options, (capture) => save(ctx, capture, options))
}

export async function createManualCheckpoint(
  ctx: RepoContext,
  input: RequestInput<'checkpoint.create'>
): Promise<RequestOutput<'checkpoint.create'>> {
  const label = typeof input.label === 'string' ? input.label.trim() : ''
  return ok(await createCheckpoint(ctx, { kind: 'manual', label: label || 'Saved by you' }))
}

async function requireCheckpoint(ctx: RepoContext, id: unknown): Promise<string> {
  const sha = await resolveCommit(ctx, id as string)
  const known = await ctx.git.run(['log', '-g', '--format=%H', CHECKPOINT_REF], { readOnly: true })
  if (known.exitCode !== 0 || !known.stdout.split('\n').includes(sha)) {
    throw hostError('invalid_params', 'This checkpoint no longer exists')
  }
  return sha
}

/** Makes `paths` in the working tree equal to the checkpoint: written when it holds them,
 *  removed when it does not. */
async function restorePaths(ctx: RepoContext, id: string, paths: readonly string[]): Promise<void> {
  const index = join(ctx.gitDir, `wake-index-${randomUUID()}`)
  const env = { GIT_INDEX_FILE: index }
  try {
    await ctx.git.read(['read-tree', id], { env })
    const held = (
      await ctx.git.read(['ls-files', '-z', '--cached', '--', ...paths], {
        env,
        literalPaths: true
      })
    )
      .split('\0')
      .filter(Boolean)
    if (held.length > 0) {
      await ctx.git.read(['checkout-index', '-f', '-q', '-z', '--stdin'], {
        env,
        stdin: held.map((path) => `${path}\0`).join('')
      })
    }
    for (const path of paths) {
      const inCheckpoint = held.some((file) => file === path || file.startsWith(`${path}/`))
      if (inCheckpoint) continue
      // A folder that took the place of the file is not what the checkpoint replaced: keep it.
      const stats = await lstat(insideRoot(ctx, path)).catch(() => null)
      if (stats && !stats.isDirectory()) await removeInside(ctx, path)
    }
  } finally {
    await rm(index, { force: true })
    await rm(`${index}.lock`, { force: true })
  }
}

/**
 * Puts the working tree back to a checkpoint: all of it, or only `paths`. HEAD and the branch
 * stay where they are, so what comes back shows as changes. It saves a checkpoint first, so
 * the restore itself can be undone.
 */
export async function restoreCheckpoint(
  ctx: RepoContext,
  input: RequestInput<'checkpoint.restore'>,
  limits: Pick<CheckpointOptions, 'maxUntrackedBytes'> = {}
): Promise<RequestOutput<'checkpoint.restore'>> {
  const id = await requireCheckpoint(ctx, input.id)
  if (input.paths !== undefined) {
    if (!Array.isArray(input.paths) || input.paths.length === 0) {
      throw hostError('invalid_params', 'Bad path list')
    }
    for (const path of input.paths) insideRoot(ctx, path)
    const before = await createCheckpoint(ctx, {
      ...limits,
      kind: 'restore',
      label: `Before restoring ${describePaths(input.paths)}`,
      include: input.paths
    })
    await restorePaths(ctx, id, input.paths)
    return ok({ checkpoint: before.id })
  }

  const operation = readOperation(ctx)
  if (operation) {
    return failure('other', `Finish or abort the ${operation} before you restore a checkpoint.`)
  }
  // The restore writes every file of the checkpoint, also over a file that git ignores now or
  // that is too large for an ordinary checkpoint: the checkpoint taken first must hold those.
  const overwritten = (
    await ctx.git.read(['ls-tree', '-r', '-z', '--name-only', id], { readOnly: true })
  )
    .split('\0')
    .filter(Boolean)
  const before = await captureWorkingTree(
    ctx,
    { ...limits, include: overwritten },
    async (capture) => {
      const saved = await save(ctx, capture, {
        kind: 'restore',
        label: 'Before restoring a checkpoint'
      })
      // The temporary index holds the working tree, so only the files that differ are rewritten.
      await ctx.git.read(['read-tree', '--reset', '-u', id], { env: capture.env })
      return saved
    }
  )
  // Staged entries of files that the restore removed would show as deletions of files HEAD
  // never had.
  const head = await revParse(ctx, 'HEAD')
  await ctx.git.read(head ? ['read-tree', '--reset', 'HEAD'] : ['read-tree', '--empty'])
  return ok({ checkpoint: before.id })
}

export function describePaths(paths: readonly string[]): string {
  const only = paths.length === 1 ? paths[0] : undefined
  return only ? (only.split('/').pop() ?? only) : `${paths.length} files`
}
