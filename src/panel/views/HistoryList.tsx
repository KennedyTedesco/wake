import { useVirtualizer } from '@tanstack/react-virtual'
import {
  ArrowUp,
  Copy,
  ExternalLink,
  GitBranch,
  GitBranchPlus,
  GitCommitVertical,
  RotateCcw,
  Search,
  Tag,
  Undo2,
  X
} from 'lucide-react'
import { type KeyboardEvent, useEffect, useRef } from 'react'
import type { Commit, RepoSnapshot } from '../../shared/model'
import { openExternal } from '../lib/bridge'
import { copyText } from '../lib/clipboard'
import { commitUrl, hostLabel, timeAgo } from '../lib/format'
import { refNameError, sanitizeRefName } from '../lib/refName'
import {
  loadHistory,
  openDialog,
  run,
  selectCommit,
  setHistoryQuery,
  toast,
  undoCommit,
  useStore
} from '../state/store'
import { Avatar } from '../ui/Avatar'
import { contextMenu, type MenuItem } from '../ui/Menu'

export type ParsedRef = { kind: 'head' | 'branch' | 'tag' | 'remote'; label: string }

/** Classifies `commit.refs` using the repository's active branch and remote name. */
export function parseCommitRefs(refs: readonly string[], repo: RepoSnapshot): ParsedRef[] {
  const headBranch = repo.head.kind === 'branch' ? repo.head.name : null
  const remotePrefix = `${repo.remote?.name ?? 'origin'}/`
  const local = new Set<string>()
  const parsed: ParsedRef[] = []
  for (const raw of refs) {
    const ref = raw.trim()
    if (!ref || ref === 'HEAD' || ref.endsWith('/HEAD')) continue
    if (ref.startsWith('tag:')) {
      const name = ref.slice('tag:'.length).trim()
      if (name) parsed.push({ kind: 'tag', label: name })
    } else if (headBranch && ref === headBranch) {
      local.add(ref)
      parsed.push({ kind: 'head', label: ref })
    } else if (ref.startsWith(remotePrefix)) {
      parsed.push({ kind: 'remote', label: ref })
    } else {
      local.add(ref)
      parsed.push({ kind: 'branch', label: ref })
    }
  }
  const order: Record<ParsedRef['kind'], number> = { head: 0, branch: 1, tag: 2, remote: 3 }
  return parsed
    .filter((item) => item.kind !== 'remote' || !local.has(item.label.slice(remotePrefix.length)))
    .sort((a, b) => order[a.kind] - order[b.kind])
}

export function commitMenu(commit: Commit, repo: RepoSnapshot): MenuItem[] {
  const isHead = repo.lastCommit?.sha === commit.sha
  const url = repo.remote ? commitUrl(repo.remote, commit.sha) : null
  return [
    ...(isHead && commit.unpushed
      ? [
          { label: 'Undo commit', icon: Undo2, onSelect: () => void undoCommit() },
          { separator: true } as const
        ]
      : []),
    {
      label: 'Revert changes in commit',
      icon: RotateCcw,
      onSelect: () =>
        void run(
          'commit.revert',
          { sha: commit.sha },
          { title: 'Could not revert the commit', success: `Reverted ${commit.shortSha}` }
        )
    },
    {
      label: 'Reset to commit…',
      icon: Undo2,
      disabled: isHead,
      onSelect: () =>
        openDialog({
          kind: 'confirm',
          title: `Reset ${repo.head.kind === 'branch' ? repo.head.name : 'HEAD'} to ${commit.shortSha}?`,
          body: 'Every commit after this one is undone, and its changes stay in your working tree so nothing is lost. Pushed commits then need a force push.',
          confirmLabel: 'Reset to commit',
          destructive: true,
          onConfirm: async () => {
            await run(
              'commit.resetTo',
              { sha: commit.sha },
              { title: 'Could not reset', success: `Reset to ${commit.shortSha}` }
            )
          }
        })
    },
    {
      label: 'Cherry-pick commit',
      icon: GitCommitVertical,
      disabled: isHead,
      onSelect: () =>
        void run(
          'commit.cherryPick',
          { sha: commit.sha },
          { title: 'Could not cherry-pick', success: `Cherry-picked ${commit.shortSha}` }
        )
    },
    {
      label: 'Check out commit',
      icon: GitCommitVertical,
      onSelect: () =>
        openDialog({
          kind: 'confirm',
          title: `Check out ${commit.shortSha}?`,
          body: 'You leave your branch and look at the repository as it was at this commit (detached HEAD). Switch back to a branch to keep working.',
          confirmLabel: 'Check out',
          onConfirm: async () => {
            await run(
              'commit.checkout',
              { sha: commit.sha },
              { title: 'Could not check out the commit', success: `Checked out ${commit.shortSha}` }
            )
          }
        })
    },
    { separator: true },
    {
      label: 'New branch from commit…',
      icon: GitBranchPlus,
      onSelect: () =>
        openDialog({
          kind: 'prompt',
          title: `New branch from ${commit.shortSha}`,
          label: 'Name',
          initial: '',
          placeholder: 'feature/my-change',
          confirmLabel: 'Create branch',
          validate: (value) => refNameError(value, []),
          preview: (value) =>
            sanitizeRefName(value) !== value.trim() ? sanitizeRefName(value) : null,
          onSubmit: (value) =>
            run(
              'branch.create',
              { name: sanitizeRefName(value), startPoint: commit.sha },
              { title: 'Could not create the branch', success: `Created ${sanitizeRefName(value)}` }
            )
        })
    },
    {
      label: 'Create tag…',
      icon: Tag,
      onSelect: () =>
        openDialog({
          kind: 'prompt',
          title: `Tag ${commit.shortSha}`,
          label: 'Tag name',
          initial: '',
          placeholder: 'v1.0.0',
          confirmLabel: 'Create tag',
          validate: (value) => refNameError(value, []),
          preview: (value) =>
            sanitizeRefName(value) !== value.trim() ? sanitizeRefName(value) : null,
          onSubmit: (value) =>
            run(
              'tag.create',
              { name: sanitizeRefName(value), sha: commit.sha },
              { title: 'Could not create the tag', success: `Tagged ${sanitizeRefName(value)}` }
            )
        })
    },
    { separator: true },
    { label: 'Copy SHA', icon: Copy, onSelect: () => copyText(commit.sha) && toast('SHA copied') },
    {
      label: 'Copy summary',
      icon: Copy,
      onSelect: () => copyText(commit.summary) && toast('Summary copied')
    },
    ...(url && repo.remote
      ? [
          {
            label: `View on ${hostLabel(repo.remote)}`,
            icon: ExternalLink,
            onSelect: () => void openExternal(url)
          }
        ]
      : [])
  ]
}

export function HistoryList({ repo }: { repo: RepoSnapshot }) {
  const history = useStore((state) => state.history)
  const scrollRef = useRef<HTMLDivElement>(null)
  const commits = history.commits
  const virtualizer = useVirtualizer({
    count: commits.length + (history.hasMore ? 1 : 0),
    getScrollElement: () => scrollRef.current,
    estimateSize: () => 52,
    overscan: 10
  })
  const items = virtualizer.getVirtualItems()
  const last = items.at(-1)

  useEffect(() => {
    if (last && last.index >= commits.length - 1 && history.hasMore && !history.loading)
      void loadHistory(false)
  }, [last, commits.length, history.hasMore, history.loading])

  // Searching waits for a pause in typing.
  const searchTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(() => () => clearTimeout(searchTimer.current ?? undefined), [])

  const onSearch = (value: string) => {
    setHistoryQuery(value)
    clearTimeout(searchTimer.current ?? undefined)
    searchTimer.current = setTimeout(() => void loadHistory(true), 250)
  }

  const selectedIndex = commits.findIndex((commit) => commit.sha === history.selectedSha)
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'Enter') {
      const commit = commits[selectedIndex]
      if (commit) {
        event.preventDefault()
        void selectCommit(commit.sha, true)
      }
      return
    }
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
    event.preventDefault()
    if (commits.length === 0) return
    const next =
      selectedIndex < 0
        ? event.key === 'ArrowDown'
          ? 0
          : commits.length - 1
        : Math.max(
            0,
            Math.min(commits.length - 1, selectedIndex + (event.key === 'ArrowDown' ? 1 : -1))
          )
    const commit = commits[next]
    if (commit) {
      void selectCommit(commit.sha, false)
      virtualizer.scrollToIndex(next, { align: 'auto' })
    }
  }

  return (
    <div className="history">
      <label className="search list-search">
        <Search size={14} aria-hidden />
        <input
          className="search-input"
          aria-label="Search commits"
          placeholder="Search commits (/)"
          value={history.query}
          spellCheck={false}
          onChange={(event) => onSearch(event.target.value)}
        />
        {history.query ? (
          <button
            type="button"
            className="icon-button"
            aria-label="Clear search"
            onClick={() => onSearch('')}
          >
            <X size={12} />
          </button>
        ) : null}
      </label>
      <div
        ref={scrollRef}
        className="commit-list"
        role="listbox"
        tabIndex={0}
        aria-label="Commits"
        aria-activedescendant={
          selectedIndex >= 0 && items.some((item) => item.index === selectedIndex)
            ? `commit-${commits[selectedIndex]?.sha}`
            : undefined
        }
        onKeyDown={onKeyDown}
      >
        {commits.length === 0 && !history.loading ? (
          <p className="empty-hint">
            {history.query ? 'No commit matches your search.' : 'No commits yet.'}
          </p>
        ) : null}
        <div style={{ blockSize: virtualizer.getTotalSize(), position: 'relative' }}>
          {items.map((item) => {
            const commit = commits[item.index]
            if (!commit) {
              return (
                <div
                  key="more"
                  role="status"
                  aria-label="Loading more commits"
                  className="commit-row loading"
                  style={{ transform: `translateY(${item.start}px)` }}
                >
                  <span className="avatar skeleton" />
                  <div className="commit-main">
                    <span className="skeleton" style={{ inlineSize: '72%' }} />
                    <span className="skeleton" style={{ inlineSize: '40%' }} />
                  </div>
                </div>
              )
            }
            const refs = parseCommitRefs(commit.refs, repo).filter((ref) => ref.kind !== 'remote')
            return (
              <div
                key={commit.sha}
                id={`commit-${commit.sha}`}
                role="option"
                tabIndex={-1}
                aria-selected={commit.sha === history.selectedSha}
                className="commit-row"
                style={{ transform: `translateY(${item.start}px)` }}
                onClick={() => void selectCommit(commit.sha)}
                onKeyDown={undefined}
                onContextMenu={contextMenu(() => commitMenu(commit, repo))}
              >
                <Avatar name={commit.authorName} />
                <div className="commit-main">
                  <span className="commit-top">
                    <span className="commit-summary">{commit.summary || '(no message)'}</span>
                    {commit.unpushed ? (
                      <span
                        className="unpushed"
                        role="img"
                        data-tip="Not pushed yet"
                        aria-label="Not pushed yet"
                      >
                        <ArrowUp size={12} strokeWidth={2.5} aria-hidden />
                      </span>
                    ) : null}
                  </span>
                  <span className="commit-meta">
                    <span className="commit-byline">
                      {commit.authorName} · {timeAgo(commit.authorDate)}
                    </span>
                    {refs.slice(0, 2).map((ref) => (
                      <span
                        key={`${ref.kind}:${ref.label}`}
                        className="tag"
                        data-tone={ref.kind === 'head' ? 'accent' : undefined}
                        data-tip={ref.label}
                      >
                        {ref.kind === 'tag' ? (
                          <Tag size={10} aria-hidden />
                        ) : ref.kind === 'head' || ref.kind === 'branch' ? (
                          <GitBranch size={10} aria-hidden />
                        ) : null}
                        <span>{ref.label}</span>
                      </span>
                    ))}
                    {refs.length > 2 ? (
                      <span
                        className="tag"
                        data-tip={refs
                          .slice(2)
                          .map((ref) => ref.label)
                          .join(', ')}
                      >
                        +{refs.length - 2}
                      </span>
                    ) : null}
                  </span>
                </div>
              </div>
            )
          })}
        </div>
      </div>
    </div>
  )
}
