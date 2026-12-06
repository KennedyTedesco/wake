// `commit.*` and `changes.*`: the GitHub Desktop model. The index is an implementation detail: a
// commit holds exactly the files and lines the person ticked, whatever was staged before.
import { access, appendFile, constants, readFile, realpath, rm } from 'node:fs/promises'
import { dirname, isAbsolute, join, relative, sep } from 'node:path'
import { parsePatch } from '../shared/diff/parse'
import { buildPartialPatch } from '../shared/diff/patch'
import type { OpResult } from '../shared/model'
import type { RequestInput, RequestOutput, WorkingFileRef } from '../shared/protocol'
import { insideRoot, patchHash, requirePath, resolveCommit, workingPatch } from './diff'
import { type Failure, failure, gitFailure, hostError, ok } from './failure'
import { type GitOptions, HOOK_TIMEOUT_MS } from './git'
import type { RepoContext } from './repo'
import { isHeadPushed, readOperation, readStatus } from './status'

/** Runs a mutating git command and answers its `OpResult`. */
export async function runOp(
  ctx: RepoContext,
  args: readonly string[],
  options: GitOptions & { hookRan?: boolean; command?: string } = {}
): Promise<OpResult> {
  const result = await ctx.git.run(args, options)
  return result.exitCode === 0 ? ok() : gitFailure(args, result, options)
}

/** Runs a command that takes a list of paths on stdin, so any number of them fits. */
function pathsOnStdin(args: readonly string[], paths: readonly string[]) {
  return {
    args: [...args, '--pathspec-from-file=-', '--pathspec-file-nul'],
    stdin: paths.map((path) => `${path}\0`).join('')
  }
}

async function runWithPaths(ctx: RepoContext, args: readonly string[], paths: readonly string[]) {
  if (paths.length === 0) return ok()
  const command = pathsOnStdin(args, paths)
  return runOp(ctx, command.args, { stdin: command.stdin, literalPaths: true })
}

async function hasHead(ctx: RepoContext): Promise<boolean> {
  const result = await ctx.git.run(['rev-parse', '--verify', '-q', 'HEAD'], { readOnly: true })
  return result.exitCode === 0
}

export function splitMessage(message: string): { summary: string; description: string } {
  const lines = message.replace(/\r\n/g, '\n').trim().split('\n')
  return { summary: lines[0]?.trim() ?? '', description: lines.slice(1).join('\n').trim() }
}

const STALE_MESSAGE = (path: string) => `${path} changed since you selected lines. Review it again.`

/** The partial patch for a line selection, or a stale failure when the file changed since the
 *  panel read its diff. Null when the selection holds no change. */
async function selectionPatch(
  ctx: RepoContext,
  file: WorkingFileRef,
  hash: string,
  lines: readonly number[],
  mode: 'stage' | 'discard'
): Promise<{ patch: string | null } | Failure> {
  const { patch } = await workingPatch(ctx, file)
  if (patchHash(patch) !== hash) return failure('stale', STALE_MESSAGE(file.path))
  try {
    return { patch: buildPartialPatch(parsePatch(patch), new Set(lines), mode) }
  } catch (error) {
    throw hostError('invalid_params', error instanceof Error ? error.message : String(error))
  }
}

export async function hookInstalled(ctx: RepoContext): Promise<boolean> {
  const configured = (
    await ctx.git.run(['config', '--path', 'core.hooksPath'], { readOnly: true })
  ).stdout.trim()
  const dir = configured
    ? isAbsolute(configured)
      ? configured
      : join(ctx.root, configured)
    : join(ctx.commonDir, 'hooks')
  const mode = process.platform === 'win32' ? constants.F_OK : constants.X_OK
  for (const hook of ['pre-commit', 'prepare-commit-msg', 'commit-msg']) {
    if (
      await access(join(dir, hook), mode).then(
        () => true,
        () => false
      )
    )
      return true
  }
  return false
}

async function saveIndexTree(ctx: RepoContext): Promise<string | null> {
  const result = await ctx.git.run(['write-tree'], { readOnly: true })
  return result.exitCode === 0 ? result.stdout.trim() : null
}

async function restoreIndexTree(ctx: RepoContext, tree: string | null): Promise<void> {
  if (!tree) return
  await ctx.git.run(['read-tree', '--reset', tree]).catch(() => {})
}

export async function createCommit(
  ctx: RepoContext,
  input: RequestInput<'commit.create'>
): Promise<RequestOutput<'commit.create'>> {
  let summary = input.summary.trim()
  const description = input.description.trim()
  if (!summary && !input.amend) throw hostError('invalid_params', 'Write a summary first')
  if (!Array.isArray(input.files)) throw hostError('invalid_params', 'Bad file list')

  const op = readOperation(ctx)
  if (op === 'rebase' || op === 'cherry-pick' || op === 'revert') {
    return failure('other', `Finish or abort the ${op} in progress before committing.`)
  }
  const status = await readStatus(ctx)
  const conflicted = status.files.filter((file) => file.kind === 'conflicted')
  if (conflicted.length > 0) {
    const names = conflicted.map((file) => file.path).join(', ')
    return failure('conflicts', `Resolve the conflicts first: ${names}.`)
  }
  // During a merge, resetting the index and staging a subset would silently drop merged changes.
  if (op === 'merge') {
    const hasLinePick = input.files.some((file) => file.selection.kind === 'lines')
    const selectedPaths = new Set(input.files.map((file) => file.path))
    const missingTracked = status.files.some(
      (file) => file.kind !== 'untracked' && !selectedPaths.has(file.path)
    )
    if (hasLinePick || missingTracked) {
      return failure(
        'other',
        'Cannot create a partial commit during a merge. Include all merged files or use Continue merge.'
      )
    }
  }

  // Check every line selection before touching the index, so a stale one changes nothing.
  const partials: string[] = []
  const whole: string[] = []
  for (const file of input.files) {
    requirePath(file.path)
    if (file.selection.kind === 'all') {
      whole.push(file.path)
      if (file.oldPath) whole.push(file.oldPath)
      continue
    }
    const built = await selectionPatch(
      ctx,
      file,
      file.selection.hash,
      file.selection.lines,
      'stage'
    )
    if ('ok' in built) return built
    if (built.patch) partials.push(built.patch)
  }

  if (input.amend && !summary && description) {
    summary = (await lastMessage(ctx)).summary
  }

  const savedTree = await saveIndexTree(ctx)
  const rollback = async <T>(out: T): Promise<T> => {
    await restoreIndexTree(ctx, savedTree)
    return out
  }

  const reset = await resetIndex(ctx)
  if (!reset.ok) return rollback(reset)
  const added = await runWithPaths(ctx, ['add', '-A'], whole)
  if (!added.ok) return rollback(added)
  for (const patch of partials) {
    const applied = await runOp(ctx, ['apply', '--cached', '--whitespace=nowarn', '-'], {
      stdin: patch
    })
    if (!applied.ok) return rollback(applied)
  }

  const message = description ? `${summary}\n\n${description}` : summary
  const args = [
    'commit',
    ...(input.amend ? ['--amend'] : []),
    ...(message ? ['-F', '-'] : ['--no-edit'])
  ]
  const result = await ctx.git.run(args, { stdin: message, timeoutMs: HOOK_TIMEOUT_MS })
  if (result.exitCode !== 0) {
    return rollback(
      gitFailure(args, result, {
        hookRan: await hookInstalled(ctx),
        command: input.amend ? 'git commit --amend' : 'git commit'
      })
    )
  }
  const sha = (await ctx.git.read(['rev-parse', 'HEAD'], { readOnly: true })).trim()
  return ok({ sha })
}

/** Puts the index back to HEAD (or empty on an unborn branch) in O(index) time. */
async function resetIndex(ctx: RepoContext): Promise<OpResult> {
  if (await hasHead(ctx)) return runOp(ctx, ['read-tree', '--reset', 'HEAD'])
  return runOp(ctx, ['read-tree', '--empty'])
}

export async function undoCommit(ctx: RepoContext): Promise<RequestOutput<'commit.undo'>> {
  if (!(await hasHead(ctx))) return failure('other', 'There is no commit to undo.')
  if (await isHeadPushed(ctx)) {
    return failure(
      'other',
      'This commit is already pushed, so it cannot be undone. Revert it instead.'
    )
  }
  const message = splitMessage(
    await ctx.git.read(['log', '-1', '--format=%B', 'HEAD'], { readOnly: true })
  )
  const hasParent =
    (await ctx.git.run(['rev-parse', '--verify', '-q', 'HEAD^1'], { readOnly: true })).exitCode ===
    0
  if (!hasParent) {
    const symbolic = await ctx.git.run(['symbolic-ref', '-q', 'HEAD'], { readOnly: true })
    if (symbolic.exitCode !== 0) {
      return failure('other', 'Cannot undo the initial commit while HEAD is detached.')
    }
  }
  const undone = hasParent
    ? await runOp(ctx, ['reset', '--soft', 'HEAD~1'])
    : await runOp(ctx, ['update-ref', '-d', 'HEAD'])
  return undone.ok ? ok(message) : undone
}

export async function lastMessage(ctx: RepoContext): Promise<RequestOutput<'commit.lastMessage'>> {
  if (!(await hasHead(ctx))) return { summary: '', description: '' }
  return splitMessage(await ctx.git.read(['log', '-1', '--format=%B', 'HEAD'], { readOnly: true }))
}

export async function revertCommit(ctx: RepoContext, input: { sha: string }): Promise<OpResult> {
  const sha = await resolveCommit(ctx, input.sha)
  const parents = (
    await ctx.git.read(['rev-list', '--parents', '-n', '1', sha], { readOnly: true })
  )
    .trim()
    .split(' ')
  const mainline = parents.length > 2 ? ['-m', '1'] : []
  return runOp(ctx, ['revert', '--no-edit', ...mainline, sha], { timeoutMs: HOOK_TIMEOUT_MS })
}

export async function resetToCommit(ctx: RepoContext, input: { sha: string }): Promise<OpResult> {
  return runOp(ctx, ['reset', '-q', '--mixed', await resolveCommit(ctx, input.sha)])
}

export async function checkoutCommit(ctx: RepoContext, input: { sha: string }): Promise<OpResult> {
  return runOp(ctx, ['checkout', '-q', '--detach', await resolveCommit(ctx, input.sha)])
}

export async function cherryPick(ctx: RepoContext, input: { sha: string }): Promise<OpResult> {
  return runOp(ctx, ['cherry-pick', await resolveCommit(ctx, input.sha)], {
    timeoutMs: HOOK_TIMEOUT_MS
  })
}

async function existsInHead(ctx: RepoContext, path: string): Promise<boolean> {
  const result = await ctx.git.run(['cat-file', '-e', `HEAD:${path}`], { readOnly: true })
  return result.exitCode === 0
}

/** Checks that the parent directory resolves inside the repo root so symlink dirs cannot escape. */
async function assertParentInsideRoot(ctx: RepoContext, full: string, path: string): Promise<void> {
  const rootReal = await realpath(ctx.root).catch(() => ctx.root)
  const parentReal = await realpath(dirname(full)).catch(() => null)
  if (!parentReal) return
  const rel = relative(rootReal, parentReal)
  if (rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel)) {
    throw hostError('invalid_params', `${path} traverses outside the repository`)
  }
}

export async function discardChanges(
  ctx: RepoContext,
  input: RequestInput<'changes.discard'>
): Promise<OpResult> {
  if (!Array.isArray(input.files)) throw hostError('invalid_params', 'Bad file list')
  const headExists = await hasHead(ctx)
  const restore: string[] = []
  const unstage: string[] = []
  const remove: string[] = []
  for (const file of input.files) {
    insideRoot(ctx, file.path)
    if (file.oldPath) insideRoot(ctx, file.oldPath)
    if (file.kind === 'untracked') {
      remove.push(file.path)
    } else if (!headExists || file.kind === 'added') {
      unstage.push(file.path)
      remove.push(file.path)
    } else if (file.kind === 'renamed' || file.kind === 'copied') {
      if (file.oldPath) restore.push(file.oldPath)
      if (await existsInHead(ctx, file.path)) {
        restore.push(file.path)
      } else {
        unstage.push(file.path)
        remove.push(file.path)
      }
    } else if (file.kind === 'conflicted' && !(await existsInHead(ctx, file.path))) {
      unstage.push(file.path)
      remove.push(file.path)
    } else {
      restore.push(file.path)
    }
  }

  // Unstage and delete before restoring so case-only renames on APFS/NTFS restore cleanly.
  const unstaged = await runWithPaths(
    ctx,
    ['rm', '--cached', '-r', '-q', '-f', '--ignore-unmatch'],
    unstage
  )
  if (!unstaged.ok) return unstaged
  for (const path of remove) {
    const full = insideRoot(ctx, path)
    await assertParentInsideRoot(ctx, full, path)
    await rm(full, { force: true, recursive: true })
  }
  const restored = await runWithPaths(
    ctx,
    ['restore', '--source=HEAD', '--staged', '--worktree'],
    restore
  )
  if (!restored.ok) return restored
  return ok()
}

export async function discardLines(
  ctx: RepoContext,
  input: RequestInput<'changes.discardLines'>
): Promise<OpResult> {
  const { file } = input
  insideRoot(ctx, file.path)
  if (file.kind === 'deleted') throw hostError('invalid_params', 'Restore the whole file instead')
  if (!Array.isArray(input.lines)) throw hostError('invalid_params', 'Bad line list')
  const built = await selectionPatch(ctx, file, input.hash, input.lines, 'discard')
  if ('ok' in built) return built
  if (!built.patch) return ok()
  const applied = await runOp(ctx, ['apply', '--reverse', '--whitespace=nowarn', '-'], {
    stdin: built.patch
  })
  if (!applied.ok) return applied
  // If the file was staged (e.g. after Undo) and now matches HEAD, clear its stale index entry.
  if (file.kind !== 'untracked' && (await hasHead(ctx))) {
    const stillChanged = await ctx.git.run(['diff', '--quiet', 'HEAD', '--', file.path], {
      readOnly: true,
      literalPaths: true
    })
    if (stillChanged.exitCode === 0) {
      await ctx.git.run(['reset', '-q', 'HEAD', '--', file.path], { literalPaths: true })
    }
  }
  return ok()
}

export async function ignorePattern(
  ctx: RepoContext,
  input: RequestInput<'changes.ignore'>
): Promise<OpResult> {
  const pattern = typeof input.pattern === 'string' ? input.pattern.trim() : ''
  if (!pattern || /[\r\n\0]/.test(pattern)) throw hostError('invalid_params', 'Bad ignore pattern')
  const file = join(ctx.root, '.gitignore')
  const current = await readFile(file, 'utf8').catch(() => '')
  const lines = current.split(/\r?\n/)
  if (lines.includes(pattern)) return ok()
  const separator = current && !current.endsWith('\n') ? '\n' : ''
  await appendFile(file, `${separator}${pattern}\n`)
  return ok()
}
