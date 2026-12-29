import { GitCommitHorizontal, Sparkles, Square } from 'lucide-react'
import { type KeyboardEvent, useRef } from 'react'
import type { RepoSnapshot } from '../../shared/model'
import { modShortcut } from '../lib/format'
import {
  commit,
  draftMessage,
  setDraft,
  stopDrafting,
  toggleAmend,
  undoCommit,
  useStore
} from '../state/store'
import { CheckField } from '../ui/Checkbox'

// Git's own convention: a summary past 50 characters is long, past 72 it gets cut in many views.
const SUMMARY_SOFT_LIMIT = 50
const SUMMARY_HARD_LIMIT = 72

export function CommitBox({ repo, includedCount }: { repo: RepoSnapshot; includedCount: number }) {
  const draft = useStore((state) => state.draft)
  const committing = useStore((state) => state.committing)
  const undoing = useStore((state) => state.undoing)
  const drafting = useStore((state) => state.drafting)
  const undoable =
    repo.lastCommit && !repo.lastCommit.pushed && !repo.operation ? repo.lastCommit : null
  const description = useRef<HTMLTextAreaElement>(null)

  const branch = repo.head.kind === 'detached' ? 'detached HEAD' : repo.head.name
  const conflicted = repo.files.some((file) => file.kind === 'conflicted')
  const canAmend = repo.lastCommit !== null && !repo.operation
  const summary = draft.summary.trim()
  const disabledReason = committing
    ? 'Committing…'
    : conflicted
      ? 'Resolve the conflicts first'
      : repo.operation
        ? `Finish the ${repo.operation} with the button above`
        : !summary
          ? 'Write a summary first'
          : includedCount === 0 && !draft.amend
            ? 'Include at least one file'
            : null

  const label = draft.amend ? 'Amend the last commit' : `Commit to ${branch}`

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
      event.preventDefault()
      if (!disabledReason) void commit()
    }
  }

  const length = draft.summary.length
  const showCount = length > SUMMARY_SOFT_LIMIT
  const amendingPushed = draft.amend && repo.lastCommit?.pushed
  const blockNotice = conflicted
    ? 'Resolve conflicts before committing.'
    : repo.operation
      ? `Finish or abort the ${repo.operation} above.`
      : amendingPushed
        ? 'Amending a pushed commit will require a force push.'
        : null

  return (
    <form
      className="commit-box"
      onSubmit={(event) => {
        event.preventDefault()
        if (!disabledReason) void commit()
      }}
      onKeyDown={onKeyDown}
    >
      {undoable ? (
        <div className="undo-bar">
          <GitCommitHorizontal size={13} className="undo-icon" />
          <span className="undo-text" data-tip={`Last commit: ${undoable.summary}`}>
            {undoable.summary}
          </span>
          <button
            type="button"
            className="link-button"
            disabled={undoing || committing}
            data-tip="Undo the last commit and keep its changes"
            onClick={() => void undoCommit()}
          >
            {undoing ? <span className="spinner" /> : 'Undo'}
          </button>
        </div>
      ) : null}
      <div className="composer" data-drafting={drafting || undefined}>
        <div className="summary-field">
          <input
            className="composer-summary"
            placeholder={
              drafting
                ? 'Writing a message…'
                : draft.amend
                  ? 'Summary of the amended commit'
                  : 'Summary'
            }
            aria-label="Commit summary"
            value={draft.summary}
            maxLength={1000}
            readOnly={drafting}
            onChange={(event) => setDraft({ summary: event.target.value })}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !event.metaKey && !event.ctrlKey) {
                event.preventDefault()
                description.current?.focus()
              }
            }}
          />
          {showCount ? (
            <span
              className="summary-count"
              data-over={length > SUMMARY_HARD_LIMIT || undefined}
              data-tip="Keep the summary under 50 characters; many tools cut it at 72"
            >
              {SUMMARY_HARD_LIMIT - length}
            </span>
          ) : null}
        </div>
        <textarea
          ref={description}
          className="composer-description"
          readOnly={drafting}
          placeholder="Description"
          aria-label="Commit description"
          rows={3}
          value={draft.description}
          onChange={(event) => setDraft({ description: event.target.value })}
        />
        <div className="composer-foot">
          <button
            type="button"
            className="ai-button"
            data-active={drafting || undefined}
            disabled={!drafting && includedCount === 0}
            aria-label={drafting ? 'Stop writing the message' : 'Write the message with AI'}
            data-tip={
              drafting
                ? 'Stop'
                : includedCount === 0
                  ? 'Include a file first'
                  : 'Write the message with AI from the included changes'
            }
            onClick={() => (drafting ? stopDrafting() : void draftMessage())}
          >
            {drafting ? <Square size={10} fill="currentColor" /> : <Sparkles size={13} />}
            <span>{drafting ? 'Stop' : 'Write with AI'}</span>
          </button>
          {canAmend ? (
            <span className="amend">
              <CheckField
                state={draft.amend ? 'on' : 'off'}
                label="Amend the last commit"
                text="Amend"
                tip={
                  repo.lastCommit?.pushed
                    ? 'This commit is already pushed: amending it needs a force push'
                    : 'Change the last commit instead of making a new one'
                }
                disabled={drafting || committing}
                onChange={(next) => void toggleAmend(next)}
              />
              {amendingPushed ? (
                <span className="tag" data-tone="warning">
                  pushed
                </span>
              ) : null}
            </span>
          ) : null}
        </div>
      </div>
      {blockNotice ? (
        <p className="commit-warning" data-tone={amendingPushed ? 'warning' : 'muted'}>
          {blockNotice}
        </p>
      ) : null}
      <button
        type="submit"
        className="button commit-button"
        data-variant={amendingPushed ? 'danger' : 'primary'}
        disabled={!!disabledReason}
        data-tip={disabledReason ?? undefined}
      >
        {committing ? <span className="spinner" /> : null}
        <span className="commit-label">{label}</span>
        <span className="kbd commit-kbd" aria-hidden>
          {modShortcut('⌘⏎', 'Ctrl+⏎')}
        </span>
      </button>
    </form>
  )
}
