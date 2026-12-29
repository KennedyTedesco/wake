import { Copy, GitBranch, MoreHorizontal, RefreshCw, Tag } from 'lucide-react'
import { type ReactNode, useLayoutEffect, useRef, useState } from 'react'
import type { RepoSnapshot } from '../../shared/model'
import { copyText } from '../lib/clipboard'
import { fullDate, plural, timeAgo } from '../lib/format'
import { selectCommit, toast, useStore } from '../state/store'
import { Avatar } from '../ui/Avatar'
import { openMenuBelow } from '../ui/Menu'
import { commitMenu, parseCommitRefs } from './HistoryList'
import { MultiFileDiff } from './MultiFileDiff'

// Only Co-authored-by trailers already appear next to the author name; keep Fixes/Signed-off-by.
const CO_AUTHOR_TRAILER = /^Co-authored-by:\s*.+<[^>]+>\s*$/i

function messageBody(body: string): string {
  const lines = body.trim().split('\n')
  while (lines.length > 0 && CO_AUTHOR_TRAILER.test(lines.at(-1) ?? '')) lines.pop()
  return lines.join('\n').trim()
}

function CommitBody({ body }: { body: string }) {
  const [expanded, setExpanded] = useState(false)
  const [overflows, setOverflows] = useState(() => body.split('\n').length > 4)
  const preRef = useRef<HTMLPreElement>(null)

  useLayoutEffect(() => {
    const node = preRef.current
    if (!node || expanded) return
    setOverflows(node.scrollHeight > node.clientHeight + 2)
  }, [expanded])

  return (
    <div className="commit-body" data-expanded={expanded || undefined}>
      <pre ref={preRef}>{body}</pre>
      {overflows || expanded ? (
        <button
          type="button"
          className="link-button"
          onClick={() => setExpanded((value) => !value)}
        >
          {expanded ? 'Show less' : 'Show more'}
        </button>
      ) : null}
    </div>
  )
}

export function CommitView({ repo, leading }: { repo: RepoSnapshot; leading: ReactNode }) {
  const history = useStore((state) => state.history)
  const details = history.details?.commit.sha === history.selectedSha ? history.details : null

  if (!history.selectedSha) {
    return (
      <div className="no-changes">
        <p className="muted">
          {history.loading ? 'Loading history…' : 'Select a commit to see its changes.'}
        </p>
      </div>
    )
  }
  if (!details) {
    return (
      <div className="browser">
        <div className="detail-head">{leading}</div>
        <div className="diff-message">
          {history.detailsError ? (
            <>
              <p>{history.detailsError}</p>
              <button
                type="button"
                className="button"
                onClick={() => void selectCommit(history.selectedSha ?? '', true)}
              >
                <RefreshCw size={13} />
                Retry
              </button>
            </>
          ) : (
            <span className="spinner" />
          )}
        </div>
      </div>
    )
  }

  const { commit, files, coAuthors } = details
  const body = messageBody(commit.body)
  const refs = parseCommitRefs(commit.refs, repo)
  const coAuthorTitle = coAuthors.map((author) => `${author.name} <${author.email}>`).join('\n')

  const header = (
    <div className="commit-head">
      <div className="commit-head-top">
        {leading}
        <h2 className="commit-title">{commit.summary || '(no message)'}</h2>
        <button
          type="button"
          className="icon-button"
          aria-label="Commit actions"
          aria-haspopup="menu"
          onClick={(event) => openMenuBelow(event.currentTarget, commitMenu(commit, repo))}
        >
          <MoreHorizontal size={14} />
        </button>
      </div>
      {body ? <CommitBody key={commit.sha} body={body} /> : null}
      <div className="commit-facts">
        <span className="commit-author" data-tip={coAuthorTitle || undefined}>
          <Avatar name={commit.authorName} />
          <span>
            <strong>{commit.authorName}</strong>
            {coAuthors.length > 0 ? ` and ${plural(coAuthors.length, 'co-author')}` : ''}
          </span>
        </span>
        <span data-tip={fullDate(commit.authorDate)}>{timeAgo(commit.authorDate)}</span>
        <button
          type="button"
          className="sha"
          data-tip="Copy the full SHA"
          onClick={() => copyText(commit.sha) && toast('SHA copied')}
        >
          {commit.shortSha}
          <Copy size={11} />
        </button>
        {refs.map((ref) => (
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
        {commit.parents.length > 1 ? <span className="tag">merge</span> : null}
        {commit.unpushed ? (
          <span className="tag" data-tone="accent">
            not pushed
          </span>
        ) : null}
      </div>
    </div>
  )

  return (
    <MultiFileDiff
      key={commit.sha}
      files={files}
      sourceFor={(file) => ({
        kind: 'commit',
        sha: commit.sha,
        file: { path: file.path, ...(file.oldPath ? { oldPath: file.oldPath } : {}) }
      })}
      header={header}
    />
  )
}
