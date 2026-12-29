import {
  ArrowDown,
  ArrowUp,
  CircleCheck,
  CircleDot,
  CircleX,
  CloudUpload,
  ExternalLink,
  GitPullRequest,
  PartyPopper,
  X
} from 'lucide-react'
import { type ReactNode, useEffect, useRef, useState } from 'react'
import type { ChangedFile, PullRequest, RepoSnapshot, Stash } from '../../shared/model'
import { DiffPane } from '../diff/DiffPane'
import { openExternal, request } from '../lib/bridge'
import { hostLabel, plural, pullRequestUrl, timeAgo } from '../lib/format'
import { focusChanges, openDialog, publish, run, sync, useStore } from '../state/store'
import { MultiFileDiff } from './MultiFileDiff'

export function ChangesDetail({ repo, leading }: { repo: RepoSnapshot; leading: ReactNode }) {
  const focus = useStore((state) => state.changesFocus)
  if (focus?.kind === 'stash') return <StashView repo={repo} leading={leading} />
  const file =
    focus?.kind === 'file' ? repo.files.find((item) => item.path === focus.path) : undefined
  if (file) return <DiffPane source={{ kind: 'working', file }} selectable leading={leading} />
  return <NoChanges repo={repo} />
}

function Suggestion({
  icon,
  title,
  body,
  action
}: {
  icon: ReactNode
  title: string
  body: string
  action: ReactNode
}) {
  return (
    <div className="suggestion">
      <span className="suggestion-icon">{icon}</span>
      <div className="suggestion-text">
        <strong>{title}</strong>
        <span className="muted">{body}</span>
      </div>
      {action}
    </div>
  )
}

// Share in-flight and latest PR lookups between Toolbar and NoChanges so they issue one call.
const prCache = new Map<string, PullRequest | null>()
const prInflight = new Map<string, Promise<PullRequest | null>>()

function fetchPullRequest(cacheKey: string, refresh: boolean): Promise<PullRequest | null> {
  const inflightKey = `${cacheKey}\0${refresh ? '1' : '0'}`
  const existing = prInflight.get(inflightKey)
  if (existing) return existing
  const promise = request('pr.current', { refresh })
    .then(
      (pr) => {
        const repoState = useStore.getState().repoState
        if (repoState?.kind === 'ready') {
          const activeBranch = repoState.repo.head.kind === 'branch' ? repoState.repo.head.name : ''
          if (`${repoState.repo.root}\0${activeBranch}` === cacheKey) {
            prCache.set(cacheKey, pr)
          }
        }
        return pr
      },
      () => null
    )
    .finally(() => {
      prInflight.delete(inflightKey)
    })
  prInflight.set(inflightKey, promise)
  return promise
}

/** The open pull request of the branch, asked again after a push changes what it holds. */
export function usePullRequest(repo: RepoSnapshot): PullRequest | null {
  const branch = repo.head.kind === 'branch' ? repo.head.name : null
  const upstream = repo.head.kind === 'branch' ? repo.head.upstream : null
  const onGitHub = repo.remote?.host === 'github' && upstream !== null && !upstream.gone
  const ahead = upstream?.ahead ?? 0
  const cacheKey = `${repo.root}\0${branch ?? ''}`
  const [found, setFound] = useState<{ key: string; pr: PullRequest | null }>(() => ({
    key: cacheKey,
    pr: prCache.get(cacheKey) ?? null
  }))
  const prev = useRef({ key: cacheKey, ahead })
  const [pushed, setPushed] = useState<{ key: string; count: number }>({ key: cacheKey, count: 0 })

  // A drop in commits ahead on the same branch means a push landed: checks or title may have changed.
  useEffect(() => {
    if (prev.current.key === cacheKey && ahead < prev.current.ahead) {
      setPushed((current) => ({
        key: cacheKey,
        count: current.key === cacheKey ? current.count + 1 : 1
      }))
    } else if (prev.current.key !== cacheKey) {
      setPushed({ key: cacheKey, count: 0 })
    }
    prev.current = { key: cacheKey, ahead }
  }, [cacheKey, ahead])

  const shouldRefresh = pushed.key === cacheKey && pushed.count > 0

  useEffect(() => {
    if (!branch || !onGitHub) return
    let live = true
    void fetchPullRequest(cacheKey, shouldRefresh).then((pr) => {
      if (live) setFound({ key: cacheKey, pr })
    })
    return () => {
      live = false
    }
  }, [branch, cacheKey, onGitHub, shouldRefresh])

  if (!branch || !onGitHub) return null
  if (found.key === cacheKey) return found.pr
  return prCache.get(cacheKey) ?? null
}

const CHECKS = {
  passing: { label: 'Checks passing', icon: <CircleCheck size={13} /> },
  failing: { label: 'Checks failing', icon: <CircleX size={13} /> },
  pending: { label: 'Checks running', icon: <CircleDot size={13} /> }
} as const

const REVIEWS = {
  approved: 'Approved',
  'changes-requested': 'Changes requested',
  'review-required': 'Review required'
} as const

/** The branch's open pull request, first and big: the place most people go next. */
function PullRequestCard({ pr }: { pr: PullRequest }) {
  return (
    <section className="pr-card" aria-label={`Pull request #${pr.number}`}>
      <span className="pr-card-icon" data-draft={pr.draft || undefined}>
        <GitPullRequest size={20} />
      </span>
      <div className="pr-card-text">
        <span className="pr-card-kicker">
          {pr.draft ? 'Draft pull request' : 'Pull request open'} · <strong>#{pr.number}</strong>
        </span>
        <strong className="pr-card-title">{pr.title}</strong>
        <span className="pr-card-chips">
          {pr.checks ? (
            <span className="pr-chip" data-tone={pr.checks}>
              {CHECKS[pr.checks].icon}
              {CHECKS[pr.checks].label}
            </span>
          ) : null}
          {pr.review ? (
            <span className="pr-chip" data-tone={pr.review}>
              {REVIEWS[pr.review]}
            </span>
          ) : null}
        </span>
      </div>
      <button
        type="button"
        className="button"
        data-variant="primary"
        onClick={() => void openExternal(pr.url)}
      >
        Open #{pr.number}
        <ExternalLink size={13} />
      </button>
    </section>
  )
}

export function NoChanges({ repo, compact = false }: { repo: RepoSnapshot; compact?: boolean }) {
  const syncing = useStore((state) => state.sync) !== null
  const upstream = repo.head.kind === 'branch' ? repo.head.upstream : null
  const branch = repo.head.kind === 'branch' ? repo.head.name : null
  const remote = repo.remote
  const pr = usePullRequest(repo)
  const hasLiveUpstream = upstream !== null && !upstream.gone
  const needsPublish = remote !== null && branch !== null && (!upstream || upstream.gone)
  const prUrl = remote && branch && hasLiveUpstream && !pr ? pullRequestUrl(remote, branch) : null
  const remoteName = remote?.name ?? 'origin'
  const hasSuggestions =
    (hasLiveUpstream && (upstream.ahead > 0 || upstream.behind > 0)) ||
    needsPublish ||
    prUrl !== null ||
    Boolean(remote?.webUrl)

  if (repo.files.length > 0) {
    return (
      <div className="no-changes" data-compact={compact || undefined}>
        {pr ? <PullRequestCard pr={pr} /> : null}
        <p className="muted">Select a file to see its changes.</p>
      </div>
    )
  }

  return (
    <div className="no-changes" data-compact={compact || undefined}>
      <div className="no-changes-head">
        <PartyPopper size={compact ? 22 : 28} />
        <h2>No local changes</h2>
        <p className="muted">
          Everything in <strong>{repo.repoName}</strong> is committed.
          {hasSuggestions ? ' Here are a few things you can do next.' : ''}
        </p>
      </div>
      {pr ? <PullRequestCard pr={pr} /> : null}
      <div className="suggestions">
        {hasLiveUpstream && upstream.behind > 0 ? (
          <Suggestion
            icon={<ArrowDown size={18} />}
            title={`Pull ${plural(upstream.behind, 'commit')} from ${remoteName}`}
            body={`${upstream.name} has commits that ${branch} does not have yet.`}
            action={
              <button
                type="button"
                className="button"
                data-variant="primary"
                disabled={syncing}
                onClick={() => void sync('pull')}
              >
                Pull
              </button>
            }
          />
        ) : null}
        {hasLiveUpstream && upstream.ahead > 0 ? (
          <Suggestion
            icon={<ArrowUp size={18} />}
            title={`Push ${plural(upstream.ahead, 'commit')} to ${remoteName}`}
            body="Your local commits are not on the remote yet."
            action={
              <button
                type="button"
                className="button"
                data-variant="primary"
                disabled={syncing}
                onClick={() => void sync('push')}
              >
                Push
              </button>
            }
          />
        ) : null}
        {needsPublish ? (
          <Suggestion
            icon={<CloudUpload size={18} />}
            title={upstream?.gone ? 'Republish your branch' : 'Publish your branch'}
            body={
              upstream?.gone
                ? `The upstream branch for ${branch} was deleted on ${remoteName}. Republish it to push your work.`
                : `${branch} only exists on this computer. Publish it to share it and open a pull request.`
            }
            action={
              <button
                type="button"
                className="button"
                data-variant="primary"
                disabled={syncing}
                onClick={() => void publish()}
              >
                {upstream?.gone ? 'Republish' : 'Publish'}
              </button>
            }
          />
        ) : null}
        {prUrl && remote ? (
          <Suggestion
            icon={<GitPullRequest size={18} />}
            title={remote.host === 'gitlab' ? 'Create a merge request' : 'Create a pull request'}
            body={`Ask for a review of ${branch} on ${hostLabel(remote)}.`}
            action={
              <button type="button" className="button" onClick={() => void openExternal(prUrl)}>
                Open
              </button>
            }
          />
        ) : null}
        {remote?.webUrl ? (
          <Suggestion
            icon={<ExternalLink size={18} />}
            title={`View on ${hostLabel(remote)}`}
            body="Open the repository in your browser."
            action={
              <button
                type="button"
                className="button"
                onClick={() => void openExternal(remote.webUrl ?? '')}
              >
                Open
              </button>
            }
          />
        ) : null}
      </div>
    </div>
  )
}

function StashView({ repo, leading }: { repo: RepoSnapshot; leading: ReactNode }) {
  const focus = useStore((state) => state.changesFocus)
  const revision = useStore((state) => state.revision)
  const index = focus?.kind === 'stash' ? focus.index : 0
  const [stashes, setStashes] = useState<Stash[] | null>(null)
  const [loaded, setLoaded] = useState<{ key: string; files: ChangedFile[] } | null>(null)
  const [busy, setBusy] = useState(false)

  // biome-ignore lint/correctness/useExhaustiveDependencies: `revision` reloads after any change
  useEffect(() => {
    let live = true
    request('stash.list', {}).then(
      (list) => live && setStashes(list),
      () => live && setStashes([])
    )
    return () => {
      live = false
    }
  }, [revision, repo.stashCount])

  useEffect(() => {
    if (stashes !== null && stashes.length === 0) focusChanges(null)
  }, [stashes])

  const stash = stashes?.find((item) => item.index === index) ?? null
  const stashIndex = stash?.index ?? null
  const stashKey = stash ? `${stash.index}:${stash.sha}` : null

  useEffect(() => {
    if (stashIndex === null || !stashKey) return
    let current = true
    request('stash.files', { index: stashIndex }).then(
      (list) => {
        if (current) setLoaded({ key: stashKey, files: list })
      },
      () => {
        if (current) setLoaded({ key: stashKey, files: [] })
      }
    )
    return () => {
      current = false
    }
  }, [stashIndex, stashKey])

  const files = stashKey && loaded?.key === stashKey ? loaded.files : null

  const apply = async (drop: boolean) => {
    if (busy) return
    setBusy(true)
    const done = await run(
      'stash.apply',
      { index, drop, ...(stash ? { sha: stash.sha } : {}) },
      drop
        ? { title: 'Could not restore the stash', success: 'Stash restored' }
        : { title: 'Could not apply the stash', success: 'Stash applied' }
    )
    setBusy(false)
    if (done && drop) focusChanges(null)
  }

  const header = (
    <div className="detail-head">
      {leading}
      <div className="detail-title">
        <select
          className="select"
          aria-label="Stash"
          value={index}
          onChange={(event) => focusChanges({ kind: 'stash', index: Number(event.target.value) })}
        >
          {(stashes ?? []).map((item) => (
            <option key={item.sha || item.ref} value={item.index}>
              {item.message || item.ref}
            </option>
          ))}
        </select>
        {stash ? (
          <span className="muted">
            {stash.branch ? `On ${stash.branch} · ` : ''}
            {timeAgo(stash.date)}
          </span>
        ) : null}
      </div>
      <div className="detail-actions">
        <button
          type="button"
          className="button"
          disabled={busy || !stash}
          onClick={() =>
            openDialog({
              kind: 'confirm',
              title: 'Discard this stash?',
              body: 'Its changes are deleted. This cannot be undone.',
              confirmLabel: 'Discard stash',
              destructive: true,
              onConfirm: async () => {
                setBusy(true)
                const done = await run(
                  'stash.drop',
                  { index, ...(stash ? { sha: stash.sha } : {}) },
                  { title: 'Could not discard the stash', success: 'Stash discarded' }
                )
                setBusy(false)
                if (done) {
                  const remaining = (stashes?.length ?? repo.stashCount) - 1
                  if (remaining > 0) {
                    focusChanges({ kind: 'stash', index: Math.min(index, remaining - 1) })
                  } else {
                    focusChanges(null)
                  }
                }
              }
            })
          }
        >
          Discard
        </button>
        <button
          type="button"
          className="button"
          disabled={busy || !stash}
          onClick={() => void apply(false)}
        >
          Apply
        </button>
        <button
          type="button"
          className="button"
          data-variant="primary"
          disabled={busy || !stash}
          data-tip="Apply the changes and remove the stash"
          onClick={() => void apply(true)}
        >
          Restore
        </button>
        {!leading ? (
          <button
            type="button"
            className="icon-button"
            data-tip="Close stashed changes"
            aria-label="Close stashed changes"
            onClick={() => focusChanges(null)}
          >
            <X size={14} />
          </button>
        ) : null}
      </div>
    </div>
  )

  if (files === null) {
    return (
      <div className="browser">
        {header}
        <div className="diff-message">
          <span className="spinner" />
        </div>
      </div>
    )
  }
  return (
    <MultiFileDiff
      key={stash?.sha ?? String(index)}
      files={files}
      sourceFor={(file) => ({
        kind: 'stash',
        index,
        ...(stash ? { sha: stash.sha } : {}),
        path: file.path,
        ...(file.oldPath ? { oldPath: file.oldPath } : {})
      })}
      header={header}
    />
  )
}
