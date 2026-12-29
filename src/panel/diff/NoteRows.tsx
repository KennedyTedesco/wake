import { MessageSquare, Pencil, Trash2 } from 'lucide-react'
import type { KeyboardEvent } from 'react'
import { modShortcut } from '../lib/format'
import {
  cancelDraft,
  deleteNote,
  editNote,
  type NoteAnchor,
  type NoteDraft,
  type ReviewNote,
  saveDraft,
  setDraftBody
} from '../state/notes'

export function anchorLabel(anchor: NoteAnchor): string {
  if (anchor.kind === 'file') return 'Whole file'
  const range =
    anchor.start === anchor.end ? `Line ${anchor.start}` : `Lines ${anchor.start}–${anchor.end}`
  return anchor.side === 'old' ? `${range} (removed)` : range
}

/** A saved note, shown under the lines it is about. */
export function NoteCard({ note }: { note: ReviewNote }) {
  return (
    <div className="note-row">
      <div className="note-card" data-anchor={note.anchor.kind}>
        <div className="note-card-head">
          <MessageSquare size={13} className="note-icon" />
          <span className="note-where">{anchorLabel(note.anchor)}</span>
          <span className="note-actions">
            <button
              type="button"
              className="icon-button"
              data-tip="Edit the note"
              aria-label="Edit the note"
              onClick={() => editNote(note.id)}
            >
              <Pencil size={12} />
            </button>
            <button
              type="button"
              className="icon-button"
              data-tip="Remove the note"
              aria-label="Remove the note"
              onClick={() => deleteNote(note.id)}
            >
              <Trash2 size={12} />
            </button>
          </span>
        </div>
        <p className="note-body">{note.body}</p>
      </div>
    </div>
  )
}

/** Where the person writes a new note, or edits one. Draft text lives in store so scrolling
 *  away from a virtualized row never discards what was typed. */
export function NoteComposer({ draft }: { draft: NoteDraft }) {
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
      event.preventDefault()
      if (draft.body.trim()) saveDraft(draft.body)
    } else if (event.key === 'Escape') {
      // Escape here closes the composer; it must not also leave the tab.
      event.preventDefault()
      event.stopPropagation()
      cancelDraft()
    }
  }
  return (
    <div className="note-row">
      <div className="note-card note-composer" data-anchor={draft.anchor.kind}>
        <div className="note-card-head">
          <MessageSquare size={13} className="note-icon" />
          <span className="note-where">{anchorLabel(draft.anchor)}</span>
        </div>
        <textarea
          className="input textarea note-input"
          placeholder="What should the agent change here?"
          aria-label="Note for the agent"
          value={draft.body}
          // biome-ignore lint/a11y/noAutofocus: the composer opens because the person asked to write
          autoFocus
          onChange={(event) => setDraftBody(event.target.value)}
          onKeyDown={onKeyDown}
        />
        <div className="note-composer-actions">
          <span className="muted note-hint">
            {modShortcut('⌘⏎', 'Ctrl+Enter')} to save · Esc to cancel
          </span>
          <button type="button" className="button" onClick={cancelDraft}>
            Cancel
          </button>
          <button
            type="button"
            className="button"
            data-variant="primary"
            disabled={!draft.body.trim()}
            onClick={() => saveDraft(draft.body)}
          >
            {draft.id ? 'Save' : 'Add note'}
          </button>
        </div>
      </div>
    </div>
  )
}
