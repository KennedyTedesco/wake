// The Review tab's page: every file that changed between the chosen base and the working tree,
// with marks for the files already viewed. From a checkpoint it also restores files.
import { ExternalLink, GitCompareArrows, RefreshCw, RotateCcw } from 'lucide-react'
import { type ReactNode, useCallback, useMemo } from 'react'
import type { ChangedFile, Checkpoint, CompareFile, RepoSnapshot } from '../../shared/model'
import type { DiffSource } from '../diff/useDiff'
import { fullDate, plural, timeAgo } from '../lib/format'
import { loadReview, openDialog, restoreCheckpoint, run, useStore } from '../state/store'
import { isViewed, setViewed, useViewed } from '../state/viewed'
import { MultiFileDiff, type ViewedFiles } from './MultiFileDiff'

function restorePaths(file: ChangedFile): string[] {
  return file.oldPath ? [file.path, file.oldPath] : [file.path]
}

function promptRestore(checkpoint: Checkpoint): void {
  openDialog({
    kind: 'confirm',
    title: 'Restore the working tree to this checkpoint?',
    body: `Every file goes back to how it was at “${checkpoint.label}” (${timeAgo(checkpoint.createdAt)}). Commits and the branch stay as they are. Wake saves a checkpoint of the current state first, so you can undo this.`,
    confirmLabel: 'Restore',
    onConfirm: () => restoreCheckpoint(checkpoint)
  })
}

export function ReviewDetail({ repo, leading }: { repo: RepoSnapshot; leading: ReactNode }) {
  const review = useStore((state) => state.review)
  const marks = useViewed((state) => state.marks)
  const result = review.result
  const comparison = result?.kind === 'ready' ? result.comparison : null
  const base = review.base
  const checkpoint =
    base.kind === 'checkpoint'
      ? (review.checkpoints?.find((item) => item.id === base.id) ?? null)
      : null

  const byPath = useMemo(
    () => new Map((comparison?.files ?? []).map((file) => [file.path, file])),
    [comparison]
  )
  const viewed = useMemo<ViewedFiles>(
    () => ({
      paths: new Set(
        (comparison?.files ?? []).filter((file) => isViewed(marks, file)).map((file) => file.path)
      ),
      set: (path, on) => {
        const file = byPath.get(path)
        if (file) setViewed([file], on)
      }
    }),
    [comparison, marks, byPath]
  )

  const of = base.kind === 'checkpoint' ? 'checkpoint' : 'branch'
  const label = checkpoint?.label ?? comparison?.baseLabel ?? ''
  const sourceFor = useCallback(
    (file: ChangedFile): DiffSource => ({
      kind: 'range',
      base: comparison?.base ?? '',
      target: comparison?.target ?? '',
      blob: byPath.get(file.path)?.blob ?? null,
      of,
      label,
      file: { path: file.path, ...(file.oldPath ? { oldPath: file.oldPath } : {}) }
    }),
    [comparison, byPath, of, label]
  )

  if (!result) {
    return (
      <div className="browser">
        <div className="detail-head">{leading}</div>
        <div className="diff-message">
          {review.error ? (
            <>
              <p>{review.error}</p>
              <button type="button" className="button" onClick={() => void loadReview()}>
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
  if (!comparison) {
    return (
      <div className="browser">
        <div className="detail-head">{leading}</div>
        <div className="diff-message">
          <GitCompareArrows size={20} />
          <p>{result.kind === 'unavailable' ? result.reason : ''}</p>
          <p className="muted">Pick a checkpoint in the list to compare with it.</p>
        </div>
      </div>
    )
  }

  const branch = repo.head.kind === 'branch' ? repo.head.name : 'HEAD'
  const totals = comparison.files.reduce(
    (sum, file) => ({
      additions: sum.additions + (file.additions ?? 0),
      deletions: sum.deletions + (file.deletions ?? 0)
    }),
    { additions: 0, deletions: 0 }
  )
  const header = (
    <div className="commit-head">
      <div className="commit-head-top">
        {leading}
        <h2 className="commit-title">
          {checkpoint
            ? `Changes since “${checkpoint.label}”`
            : `${branch} compared with ${comparison.baseLabel}`}
        </h2>
        {checkpoint ? (
          <button
            type="button"
            className="button"
            disabled={comparison.files.length === 0}
            title="Put every file back to this checkpoint"
            onClick={() => promptRestore(checkpoint)}
          >
            <RotateCcw size={13} />
            Restore…
          </button>
        ) : null}
      </div>
      <div className="commit-facts">
        {checkpoint ? (
          <span title={fullDate(checkpoint.createdAt)}>{timeAgo(checkpoint.createdAt)}</span>
        ) : (
          <span>{plural(comparison.commits, 'commit')}</span>
        )}
        <span>{plural(comparison.files.length, 'file')}</span>
        {totals.additions > 0 || totals.deletions > 0 ? (
          <span className="diff-stats">
            {totals.additions > 0 ? <span className="stat-add">+{totals.additions}</span> : null}
            {totals.deletions > 0 ? <span className="stat-del">−{totals.deletions}</span> : null}
          </span>
        ) : null}
        {repo.files.length > 0 ? <span>with the uncommitted changes</span> : null}
        {checkpoint && checkpoint.skipped > 0 ? (
          <span className="tag" data-tone="warning">
            {plural(checkpoint.skipped, 'large file')} not saved
          </span>
        ) : null}
      </div>
    </div>
  )

  if (comparison.files.length === 0) {
    return (
      <div className="browser">
        {header}
        <div className="diff-message">
          <p>
            {checkpoint
              ? 'Nothing changed since this checkpoint.'
              : `${branch} has no changes compared with ${comparison.baseLabel}.`}
          </p>
        </div>
      </div>
    )
  }

  const fileActions = (file: ChangedFile) => (
    <>
      {file.kind !== 'deleted' ? (
        <button
          type="button"
          className="icon-button"
          title="Open in editor"
          aria-label={`Open ${file.path} in the editor`}
          onClick={() =>
            void run(
              'workspace.openFile',
              { path: file.path },
              { title: 'Could not open the file' }
            )
          }
        >
          <ExternalLink size={13} />
        </button>
      ) : null}
      {checkpoint ? (
        <button
          type="button"
          className="icon-button"
          title="Restore this file to the checkpoint"
          aria-label={`Restore ${file.path} to the checkpoint`}
          onClick={() => void restoreCheckpoint(checkpoint, restorePaths(file))}
        >
          <RotateCcw size={13} />
        </button>
      ) : null}
    </>
  )

  return (
    <MultiFileDiff
      key={comparison.base}
      files={comparison.files satisfies CompareFile[]}
      sourceFor={sourceFor}
      header={header}
      viewed={viewed}
      fileActions={fileActions}
    />
  )
}
