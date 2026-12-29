// `compare.files` and `diff.range`: everything that changed between a base commit and the
// working tree, the way a pull request shows a branch. Both sides are object ids, so the panel
// loads a file's diff again only when one of them moved.
import type { CompareFile, FileChangeKind } from '../shared/model'
import type { RequestInput, RequestOutput } from '../shared/protocol'
import { captureWorkingTree } from './checkpoints'
import { requirePath, requireRev, resolveCommit, treeDiff } from './diff'
import { hostError } from './failure'
import { parseNumstat } from './history'
import type { RepoContext } from './repo'
import { pickRemote, readRemoteConfig } from './status'

const RAW_KINDS: Record<string, FileChangeKind> = {
  A: 'added',
  M: 'modified',
  D: 'deleted',
  R: 'renamed',
  C: 'copied',
  T: 'typechange'
}
const NO_OBJECT = /^0+$/

/** Parses `diff-tree --raw -z --no-abbrev`: the changed files with the blob each one became. */
export function parseRaw(output: string): Omit<CompareFile, 'additions' | 'deletions'>[] {
  const fields = output.split('\0')
  const files: Omit<CompareFile, 'additions' | 'deletions'>[] = []
  for (let i = 0; i < fields.length; i++) {
    const meta = fields[i] ?? ''
    if (!meta.startsWith(':')) continue
    // :<old mode> <new mode> <old oid> <new oid> <status>
    const [, , , newOid = '', status = 'M'] = meta.split(' ')
    const kind = RAW_KINDS[status[0] ?? ''] ?? 'modified'
    const blob = NO_OBJECT.test(newOid) ? null : newOid
    if (kind === 'renamed' || kind === 'copied') {
      const oldPath = fields[++i] ?? ''
      files.push({ path: fields[++i] ?? '', oldPath, kind, blob })
    } else {
      files.push({ path: fields[++i] ?? '', kind, blob })
    }
  }
  return files
}

async function revParse(ctx: RepoContext, rev: string): Promise<string | null> {
  const result = await ctx.git.run(['rev-parse', '--verify', '-q', rev], { readOnly: true })
  return result.exitCode === 0 ? result.stdout.trim() : null
}

type Base = { sha: string; label: string }

/**
 * Where the current branch left the default branch. On the default branch itself the base is
 * its upstream, so the comparison shows what is not pushed yet.
 */
async function branchBase(ctx: RepoContext): Promise<Base | string> {
  if (!(await revParse(ctx, 'HEAD'))) return 'This branch has no commits yet.'
  const [config, symbolic] = await Promise.all([
    readRemoteConfig(ctx),
    ctx.git.run(['symbolic-ref', '--short', '-q', 'HEAD'], { readOnly: true })
  ])
  const branch = symbolic.exitCode === 0 ? symbolic.stdout.trim() : null
  const remote = pickRemote(config, branch)
  let name: string | null = null
  if (remote) {
    const head = await ctx.git.run(
      ['symbolic-ref', '--short', '-q', `refs/remotes/${remote}/HEAD`],
      { readOnly: true }
    )
    const target = head.stdout.trim()
    if (head.exitCode === 0 && target.startsWith(`${remote}/`)) {
      name = target.slice(remote.length + 1)
    }
  }
  if (!name) {
    for (const candidate of ['main', 'master']) {
      if (await revParse(ctx, `refs/heads/${candidate}`)) {
        name = candidate
        break
      }
    }
  }
  if (!name) return 'Wake found no default branch to compare with.'

  const candidates =
    branch === name
      ? ['@{upstream}']
      : [...(remote ? [`refs/remotes/${remote}/${name}`] : []), `refs/heads/${name}`]
  for (const candidate of candidates) {
    if (!(await revParse(ctx, candidate))) continue
    const merged = await ctx.git.run(['merge-base', 'HEAD', candidate], { readOnly: true })
    if (merged.exitCode !== 0) continue
    const label =
      candidate === '@{upstream}'
        ? (
            await ctx.git.read(['rev-parse', '--abbrev-ref', '@{upstream}'], { readOnly: true })
          ).trim()
        : name
    return { sha: merged.stdout.trim(), label }
  }
  return branch === name
    ? `${name} is the default branch and has no upstream to compare with.`
    : `This branch shares no history with ${name}.`
}

export async function compareFiles(
  ctx: RepoContext,
  input: RequestInput<'compare.files'>
): Promise<RequestOutput<'compare.files'>> {
  let base: Base | string
  if (input.base?.kind === 'rev') {
    const sha = await resolveCommit(ctx, input.base.rev)
    base = { sha, label: sha.slice(0, 7) }
  } else if (input.base?.kind === 'branch') {
    base = await branchBase(ctx)
  } else {
    throw hostError('invalid_params', 'Bad comparison base')
  }
  if (typeof base === 'string') return { kind: 'unavailable', reason: base }
  const { sha, label } = base

  return captureWorkingTree(ctx, {}, async ({ tree }) => {
    const range = ['diff-tree', '-r', '-z', '--find-renames', sha, tree]
    const [raw, numstat, ahead] = await Promise.all([
      ctx.git.read([...range, '--raw', '--no-abbrev'], { readOnly: true }),
      ctx.git.read([...range, '--numstat'], { readOnly: true }),
      ctx.git.run(['rev-list', '--count', `${sha}..HEAD`], { readOnly: true })
    ])
    const counts = parseNumstat(numstat)
    return {
      kind: 'ready',
      comparison: {
        base: sha,
        baseLabel: label,
        target: tree,
        commits: ahead.exitCode === 0 ? Number(ahead.stdout.trim()) || 0 : 0,
        files: parseRaw(raw).map((file) => ({
          ...file,
          ...(counts.get(file.path) ?? { additions: null, deletions: null })
        }))
      }
    }
  })
}

async function resolveTree(ctx: RepoContext, rev: unknown): Promise<string> {
  requireRev(rev)
  const tree = await revParse(ctx, `${rev}^{tree}`)
  if (!tree) throw hostError('invalid_params', `${rev} is not a commit or a tree`)
  return tree
}

export async function rangeDiff(
  ctx: RepoContext,
  input: RequestInput<'diff.range'>
): Promise<RequestOutput<'diff.range'>> {
  requirePath(input.file?.path)
  if (input.file.oldPath) requirePath(input.file.oldPath)
  const [base, target] = await Promise.all([
    resolveTree(ctx, input.base),
    resolveTree(ctx, input.target)
  ])
  return treeDiff(ctx, base, target, input.file, input)
}
