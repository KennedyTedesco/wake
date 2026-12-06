// The open pull request of the current branch, from the person's own `gh` CLI and account.
// Orca's plugin API has no pull requests, and Wake makes no network requests of its own.
import { execFile } from 'node:child_process'
import type { PullRequest } from '../shared/model'
import type { RepoContext } from './repo'
import { readRemoteConfig, remoteInfo } from './status'
import { findBinary, loginPath } from './userPath'

const FIELDS = 'number,title,url,state,isDraft,reviewDecision,statusCheckRollup'
// A pull request rarely changes within this time, and every panel view would otherwise ask again.
const FRESH_MS = 60_000
const MAX_CACHE = 40

const FAILED = new Set([
  'FAILURE',
  'ERROR',
  'TIMED_OUT',
  'CANCELLED',
  'ACTION_REQUIRED',
  'STARTUP_FAILURE'
])
const WAITING = new Set(['PENDING', 'EXPECTED', 'QUEUED', 'IN_PROGRESS', 'WAITING', 'REQUESTED'])

const cache = new Map<string, { at: number; value: Promise<PullRequest | null> }>()

function hasGitHubRemote(remotes: Map<string, string>): boolean {
  for (const [name, url] of remotes) {
    if (remoteInfo(name, url).host === 'github') return true
  }
  return false
}

export async function currentPullRequest(
  ctx: RepoContext,
  refresh: boolean
): Promise<PullRequest | null> {
  const [head, config] = await Promise.all([
    ctx.git.run(['symbolic-ref', '--quiet', '--short', 'HEAD'], { readOnly: true }),
    readRemoteConfig(ctx)
  ])
  const branch = head.exitCode === 0 ? head.stdout.trim() : ''
  if (!branch || !hasGitHubRemote(config.remotes)) return null
  const key = `${ctx.root}\0${branch}`
  const cached = cache.get(key)
  if (!refresh && cached && Date.now() - cached.at < FRESH_MS) return cached.value
  const value = askGh(ctx.root).then(({ pr, cacheable }) => {
    if (!cacheable && cache.get(key)?.value === value) cache.delete(key)
    return pr
  })
  if (cache.size >= MAX_CACHE) {
    const oldest = cache.keys().next().value
    if (oldest !== undefined) cache.delete(oldest)
  }
  cache.set(key, { at: Date.now(), value })
  return value
}

async function askGh(root: string): Promise<{ pr: PullRequest | null; cacheable: boolean }> {
  const path = await loginPath()
  const gh = await findBinary('gh', path)
  if (!gh) return { pr: null, cacheable: true }
  const { promise, resolve } = Promise.withResolvers<{
    pr: PullRequest | null
    cacheable: boolean
  }>()
  // Running without a branch name lets `gh` resolve renamed tracking branches and forks too.
  execFile(
    gh,
    ['pr', 'view', '--json', FIELDS],
    {
      cwd: root,
      timeout: 15_000,
      maxBuffer: 4 * 1024 * 1024,
      env: { ...process.env, PATH: path, GH_PROMPT_DISABLED: '1', NO_COLOR: '1' }
    },
    (error, stdout, stderr) => {
      if (error) {
        const noPr = /no pull requests found/i.test(stderr ?? '')
        return resolve({ pr: null, cacheable: noPr })
      }
      try {
        resolve({ pr: readPullRequest(JSON.parse(stdout)), cacheable: true })
      } catch {
        resolve({ pr: null, cacheable: false })
      }
    }
  )
  return promise
}

/** The pull request in `gh pr view --json` output, when it is open. */
export function readPullRequest(data: unknown): PullRequest | null {
  if (!data || typeof data !== 'object') return null
  const pr = data as Record<string, unknown>
  if (pr.state !== 'OPEN' || typeof pr.number !== 'number' || typeof pr.url !== 'string')
    return null
  return {
    number: pr.number,
    title: typeof pr.title === 'string' ? pr.title : '',
    url: pr.url,
    draft: pr.isDraft === true,
    checks: summarizeChecks(pr.statusCheckRollup),
    review:
      pr.reviewDecision === 'APPROVED'
        ? 'approved'
        : pr.reviewDecision === 'CHANGES_REQUESTED'
          ? 'changes-requested'
          : pr.reviewDecision === 'REVIEW_REQUIRED'
            ? 'review-required'
            : null
  }
}

function summarizeChecks(rollup: unknown): PullRequest['checks'] {
  if (!Array.isArray(rollup) || rollup.length === 0) return null
  let pending = false
  for (const item of rollup) {
    if (!item || typeof item !== 'object') continue
    const check = item as Record<string, unknown>
    // Check runs report `status` then `conclusion`; commit statuses report one `state`.
    const outcome = check.status === 'COMPLETED' ? check.conclusion : (check.state ?? check.status)
    if (typeof outcome !== 'string') continue
    if (FAILED.has(outcome)) return 'failing'
    if (WAITING.has(outcome)) pending = true
  }
  return pending ? 'pending' : 'passing'
}
