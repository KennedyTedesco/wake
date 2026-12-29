// The Review tab's list: what to compare the working tree with. First the place where the branch
// started, then the checkpoints Wake took, newest first.
import {
  Bookmark,
  BookmarkPlus,
  Bot,
  GitCompareArrows,
  GitMerge,
  type LucideIcon,
  RotateCcw,
  Undo2
} from 'lucide-react'
import type { KeyboardEvent } from 'react'
import type { Checkpoint, CheckpointKind, RepoSnapshot } from '../../shared/model'
import { fullDate, plural, timeAgo } from '../lib/format'
import { type ReviewBase, saveCheckpoint, setReviewBase, useStore } from '../state/store'

const KIND_ICON: Record<CheckpointKind, LucideIcon> = {
  manual: Bookmark,
  discard: Undo2,
  restore: RotateCcw,
  operation: GitMerge,
  agent: Bot
}

function baseKey(base: ReviewBase): string {
  return base.kind === 'branch' ? 'branch' : base.id
}

function checkpointMeta(checkpoint: Checkpoint, currentBranch: string | null): string {
  return [
    timeAgo(checkpoint.createdAt),
    checkpoint.fileCount === 0 ? 'clean' : plural(checkpoint.fileCount, 'changed file'),
    ...(checkpoint.branch && checkpoint.branch !== currentBranch ? [`on ${checkpoint.branch}`] : [])
  ].join(' · ')
}

export function ReviewList({ repo, narrow }: { repo: RepoSnapshot; narrow: boolean }) {
  const review = useStore((state) => state.review)
  const checkpoints = review.checkpoints ?? []
  const bases: ReviewBase[] = [
    { kind: 'branch' },
    ...checkpoints.map((item): ReviewBase => ({ kind: 'checkpoint', id: item.id }))
  ]
  const selected = baseKey(review.base)
  const branch = repo.head.kind === 'branch' ? repo.head.name : null
  const comparison =
    review.base.kind === 'branch' && review.result?.kind === 'ready'
      ? review.result.comparison
      : null

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp' && event.key !== 'Enter') return
    event.preventDefault()
    const index = bases.findIndex((base) => baseKey(base) === selected)
    if (event.key === 'Enter') {
      setReviewBase(review.base, true)
      return
    }
    const next = bases[index + (event.key === 'ArrowDown' ? 1 : -1)]
    if (!next) return
    setReviewBase(next, !narrow)
    document.getElementById(`review-${baseKey(next)}`)?.scrollIntoView({ block: 'nearest' })
  }

  return (
    <div className="review">
      <div className="list-header">
        <span className="list-title">Compare the working tree with</span>
        {review.loading ? <span className="spinner" /> : null}
        <button
          type="button"
          className="icon-button"
          data-tip="Save a checkpoint of the working tree now"
          aria-label="Save a checkpoint"
          onClick={() => void saveCheckpoint()}
        >
          <BookmarkPlus size={14} />
        </button>
      </div>
      <div
        className="review-list"
        role="listbox"
        tabIndex={0}
        aria-label="Comparison bases"
        aria-activedescendant={`review-${selected}`}
        onKeyDown={onKeyDown}
      >
        <div
          id="review-branch"
          role="option"
          tabIndex={-1}
          aria-selected={selected === 'branch'}
          className="review-row"
          onClick={() => setReviewBase({ kind: 'branch' })}
          onKeyDown={undefined}
        >
          <GitCompareArrows size={15} className="review-icon" />
          <span className="review-main">
            <span className="review-title">
              {comparison ? `Where ${branch ?? 'HEAD'} started` : 'Where this branch started'}
            </span>
            <span className="review-meta">
              {comparison
                ? `${comparison.baseLabel} · ${plural(comparison.commits, 'commit')} · ${plural(comparison.files.length, 'file')}`
                : 'Every change on this branch, committed or not'}
            </span>
          </span>
        </div>
        <div className="review-group-title">Checkpoints</div>
        {review.checkpoints !== null && checkpoints.length === 0 ? (
          <p className="empty-hint">
            No checkpoints yet. Wake saves one before it discards changes, and you can save one with
            the button above.
          </p>
        ) : null}
        {checkpoints.map((checkpoint) => {
          const Icon = KIND_ICON[checkpoint.kind]
          return (
            <div
              key={checkpoint.id}
              id={`review-${checkpoint.id}`}
              role="option"
              tabIndex={-1}
              aria-selected={selected === checkpoint.id}
              className="review-row"
              title={`${checkpoint.label}\n${fullDate(checkpoint.createdAt)}`}
              onClick={() => setReviewBase({ kind: 'checkpoint', id: checkpoint.id })}
              onKeyDown={undefined}
            >
              <Icon size={15} className="review-icon" data-kind={checkpoint.kind} />
              <span className="review-main">
                <span className="review-title">{checkpoint.label}</span>
                <span className="review-meta">{checkpointMeta(checkpoint, branch)}</span>
              </span>
            </div>
          )
        })}
      </div>
    </div>
  )
}
