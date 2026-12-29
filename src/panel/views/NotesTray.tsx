import {
  Bot,
  Check,
  Copy,
  CornerDownLeft,
  MessageSquareText,
  Pencil,
  Plus,
  RefreshCw,
  Send,
  Trash2,
  X
} from 'lucide-react'
import { type KeyboardEvent, useCallback, useEffect, useMemo, useState } from 'react'
import type { AgentTarget } from '../../shared/model'
import { anchorLabel } from '../diff/NoteRows'
import { operation, request } from '../lib/bridge'
import { copyText } from '../lib/clipboard'
import { modShortcut, timeAgo } from '../lib/format'
import { formatNotes } from '../lib/notesFormat'
import {
  deleteNote,
  groupNotes,
  type NoteSource,
  type ReviewNote,
  removeNotes,
  requestNoteJump,
  restoreNotes,
  setTrayOpen,
  updateNote,
  useNotes
} from '../state/notes'
import {
  focusChanges,
  selectCommit,
  setReviewBase,
  setTab,
  showFailure,
  toast,
  useStore
} from '../state/store'
import { PathLabel } from '../ui/PathLabel'

/** Next to the Changes and History tabs: opens the review notes drawer. */
export function NotesButton() {
  const count = useNotes((state) => state.notes.length)
  const open = useNotes((state) => state.trayOpen)
  const shortcut = modShortcut('⌘⇧N', 'Ctrl+Shift+N')
  const label =
    count > 0
      ? `${count} ${count === 1 ? 'note' : 'notes'} for the agent`
      : 'Review notes for the agent'
  return (
    <button
      type="button"
      className="icon-button tabs-action"
      aria-pressed={open}
      aria-expanded={open}
      data-tip={`${label} (${shortcut})`}
      aria-label={label}
      onClick={() => setTrayOpen(!open)}
    >
      <MessageSquareText size={14} />
      {count > 0 ? (
        <span className="count" data-tone="accent">
          {count}
        </span>
      ) : null}
    </button>
  )
}

const AGENT_NAMES: Record<string, string> = {
  claude: 'Claude Code',
  codex: 'Codex',
  gemini: 'Gemini',
  opencode: 'OpenCode',
  cursor: 'Cursor',
  copilot: 'Copilot',
  amp: 'Amp',
  omp: 'OMP'
}

function agentName(agent: string | null): string {
  if (!agent) return 'Agent'
  return AGENT_NAMES[agent] ?? agent.charAt(0).toUpperCase() + agent.slice(1)
}

const STATE_LABEL: Record<AgentTarget['state'], string> = {
  working: 'Working',
  blocked: 'Needs you',
  waiting: 'Waiting',
  done: 'Done'
}

function sourceLabel(source: NoteSource): string {
  switch (source.kind) {
    case 'working':
      return 'Uncommitted'
    case 'commit':
      return `Commit ${source.shortSha}`
    case 'stash':
      return `Stash ${source.index}`
    case 'range':
      return `Since ${source.label}`
  }
}

/** Shows the diff and line a note was written on, closing overlay trays on smaller screens. */
function goTo(note: ReviewNote, dock: boolean): void {
  const repoState = useStore.getState().repoState
  if (note.source.kind === 'working') {
    if (
      repoState?.kind === 'ready' &&
      !repoState.repo.files.some((file) => file.path === note.path)
    ) {
      toast('That file has no uncommitted changes anymore.')
      return
    }
    requestNoteJump(note)
    setTab('changes')
    focusChanges({ kind: 'file', path: note.path }, true)
    if (!dock) setTrayOpen(false)
    return
  }
  if (note.source.kind === 'stash') {
    if (repoState?.kind === 'ready' && note.source.index >= repoState.repo.stashCount) {
      toast('That stash no longer exists.')
      return
    }
    requestNoteJump(note)
    setTab('changes')
    focusChanges({ kind: 'stash', index: note.source.index }, true)
    if (!dock) setTrayOpen(false)
    return
  }
  if (note.source.kind === 'range') {
    requestNoteJump(note)
    setTab('review')
    setReviewBase(
      note.source.of === 'checkpoint'
        ? { kind: 'checkpoint', id: note.source.base }
        : { kind: 'branch' }
    )
    if (!dock) setTrayOpen(false)
    return
  }
  requestNoteJump(note)
  setTab('history')
  void selectCommit(note.source.sha, true)
  if (!dock) setTrayOpen(false)
}

const NEW_AGENT = 'new'

export function NotesTray({ dock }: { dock: boolean }) {
  const open = useNotes((state) => state.trayOpen)
  const root = useNotes((state) => state.root)
  const notes = useNotes((state) => state.notes)
  const groups = useMemo(() => groupNotes(notes), [notes])
  const [targets, setTargets] = useState<AgentTarget[] | null>(null)
  const [targetError, setTargetError] = useState<string | null>(null)
  const [target, setTarget] = useState<string>(NEW_AGENT)
  const [submit, setSubmit] = useState(true)
  const [sending, setSending] = useState(false)

  const loadTargets = useCallback(async () => {
    setTargetError(null)
    try {
      const list = await request('review.targets', {})
      setTargets(list)
      // The agent that wrote the changes is most likely the one that finished last.
      const idle = list.find((agent) => agent.state === 'waiting' || agent.state === 'done')
      setTarget((current) =>
        list.some((agent) => agent.terminalId === current)
          ? current
          : ((idle ?? list[0])?.terminalId ?? NEW_AGENT)
      )
    } catch (error) {
      setTargets([])
      setTargetError(error instanceof Error ? error.message : String(error))
    }
  }, [])

  // biome-ignore lint/correctness/useExhaustiveDependencies: reload targets when the active repository switches
  useEffect(() => {
    if (open) {
      setTargets(null)
      void loadTargets()
    }
  }, [open, root, loadTargets])

  if (!open) return null

  const ordered = groups.flatMap((group) => group.notes)
  const chosen = targets?.find((agent) => agent.terminalId === target) ?? null
  const optionIds = [...(targets ?? []).map((agent) => agent.terminalId), NEW_AGENT]

  const send = async () => {
    if (ordered.length === 0 || sending) return
    setSending(true)
    const text = formatNotes(ordered)
    const result = chosen
      ? await operation('review.send', { terminalId: chosen.terminalId, text, submit })
      : await operation('review.launch', { text })
    setSending(false)
    if (!result.ok) {
      showFailure('Could not send the notes', result)
      void loadTargets()
      return
    }
    const targetRoot = root ?? undefined
    removeNotes(ordered.map((note) => note.id))
    setTrayOpen(false)
    const what = ordered.length === 1 ? 'the note' : `${ordered.length} notes`
    const who = chosen ? `${agentName(chosen.agent)} (${chosen.title})` : 'a new agent'
    toast(`Sent ${what} to ${who}.`, 'success', {
      label: 'Restore notes',
      run: () => restoreNotes(ordered, targetRoot)
    })
  }

  const copy = () => {
    if (copyText(formatNotes(ordered)))
      toast(`Copied ${ordered.length === 1 ? 'the note' : `${ordered.length} notes`}.`, 'success')
  }

  const clear = () => {
    const targetRoot = root ?? undefined
    removeNotes(ordered.map((note) => note.id))
    toast('Removed every note.', 'info', {
      label: 'Undo',
      run: () => restoreNotes(ordered, targetRoot)
    })
  }

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== 'Escape' || event.defaultPrevented) return
    event.preventDefault()
    setTrayOpen(false)
  }

  const onTargetKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const forward = event.key === 'ArrowDown' || event.key === 'ArrowRight'
    const backward = event.key === 'ArrowUp' || event.key === 'ArrowLeft'
    if (!forward && !backward) return
    event.preventDefault()
    const index = Math.max(0, optionIds.indexOf(target))
    const nextIndex = (index + (forward ? 1 : -1) + optionIds.length) % optionIds.length
    const next = optionIds[nextIndex]
    if (!next) return
    setTarget(next)
    event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="radio"]')[nextIndex]?.focus()
  }

  return (
    <aside className="notes-tray" aria-label="Notes for the agent" onKeyDown={onKeyDown}>
      <header className="notes-tray-head">
        <MessageSquareText size={15} />
        <h2>Notes for the agent</h2>
        <span className="count">{ordered.length}</span>
        <button
          type="button"
          className="icon-button"
          aria-label="Close"
          data-tip="Close (Esc)"
          onClick={() => setTrayOpen(false)}
        >
          <X size={15} />
        </button>
      </header>

      {ordered.length === 0 ? (
        <div className="notes-empty">
          <p>No notes yet.</p>
          <p className="muted">
            Hover a line in a diff and click <Plus size={11} aria-hidden /> to write a note. Drag
            the <Plus size={11} aria-hidden /> over more lines to note a range.
          </p>
        </div>
      ) : (
        <div className="notes-list">
          {groups.map((group) => (
            <section key={group.key} className="notes-group">
              <div className="notes-group-head">
                <PathLabel path={group.path} />
                <span className="notes-source">{sourceLabel(group.source)}</span>
              </div>
              {group.notes.map((note) => (
                <TrayNote key={note.id} note={note} dock={dock} />
              ))}
            </section>
          ))}
        </div>
      )}

      <footer className="notes-send">
        <div className="notes-targets-head">
          <span className="notes-label">Send to</span>
          <button
            type="button"
            className="icon-button"
            data-tip="Look for agents again"
            aria-label="Look for agents again"
            onClick={() => void loadTargets()}
          >
            <RefreshCw size={13} />
          </button>
        </div>
        {targetError ? <p className="field-error">{targetError}</p> : null}
        <div
          className="notes-targets"
          role="radiogroup"
          aria-label="Send to"
          onKeyDown={onTargetKeyDown}
        >
          {targets === null ? (
            <div className="notes-targets-loading">
              <span className="spinner" />
              <span className="muted">Looking for running agents…</span>
            </div>
          ) : (
            targets.map((agent) => (
              <TargetOption
                key={agent.terminalId}
                id={agent.terminalId}
                selected={target === agent.terminalId}
                onSelect={setTarget}
              >
                <Bot size={14} className="target-icon" />
                <span className="target-text">
                  <span className="target-name">{agent.title}</span>
                  <span className="target-meta">
                    {agentName(agent.agent)} ·{' '}
                    <span data-state={agent.state}>{STATE_LABEL[agent.state]}</span> ·{' '}
                    {timeAgo(agent.since)}
                  </span>
                </span>
              </TargetOption>
            ))
          )}
          <TargetOption id={NEW_AGENT} selected={target === NEW_AGENT} onSelect={setTarget}>
            <Plus size={14} className="target-icon" />
            <span className="target-text">
              <span className="target-name">New agent</span>
              <span className="target-meta">
                Starts the agent from Wake's settings with these notes
              </span>
            </span>
          </TargetOption>
        </div>
        {chosen ? (
          <label
            className="notes-submit"
            data-tip="Off: the notes wait in the agent's prompt, so you can add to them before you press Enter"
          >
            <input
              type="checkbox"
              checked={submit}
              onChange={(event) => setSubmit(event.target.checked)}
            />
            Submit at once
            <span className="muted">(off: paste only)</span>
          </label>
        ) : null}
        <div className="notes-actions">
          <button
            type="button"
            className="button"
            disabled={ordered.length === 0}
            onClick={clear}
            data-tip="Remove every note"
            aria-label="Remove every note"
          >
            <Trash2 size={13} />
          </button>
          <button type="button" className="button" disabled={ordered.length === 0} onClick={copy}>
            <Copy size={13} />
            Copy
          </button>
          <button
            type="button"
            className="button"
            data-variant="primary"
            disabled={ordered.length === 0 || sending}
            onClick={() => void send()}
          >
            <Send size={13} />
            {sending
              ? 'Sending…'
              : `Send ${ordered.length === 1 ? 'note' : `${ordered.length} notes`}`}
          </button>
        </div>
      </footer>
    </aside>
  )
}

function TargetOption({
  id,
  selected,
  onSelect,
  children
}: {
  id: string
  selected: boolean
  onSelect: (id: string) => void
  children: React.ReactNode
}) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      tabIndex={selected ? 0 : -1}
      className="target"
      onClick={() => onSelect(id)}
    >
      {children}
      {selected ? <Check size={14} className="target-check" /> : null}
    </button>
  )
}

function TrayNote({ note, dock }: { note: ReviewNote; dock: boolean }) {
  const [editing, setEditing] = useState(false)
  const [body, setBody] = useState(note.body)
  const excerpt = note.anchor.kind === 'lines' ? note.anchor.excerpt : []

  const save = () => {
    updateNote(note.id, body)
    setEditing(false)
  }
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
      event.preventDefault()
      save()
    } else if (event.key === 'Escape') {
      event.preventDefault()
      setBody(note.body)
      setEditing(false)
    }
  }

  return (
    <article className="tray-note">
      <div className="tray-note-head">
        <button
          type="button"
          className="tray-note-where"
          data-tip="Show it in the diff"
          onClick={() => goTo(note, dock)}
        >
          {anchorLabel(note.anchor)}
          <CornerDownLeft size={11} />
        </button>
        <span className="note-actions">
          <button
            type="button"
            className="icon-button"
            data-tip="Edit the note"
            aria-label="Edit the note"
            onClick={() => {
              setBody(note.body)
              setEditing(true)
            }}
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
      {excerpt.length > 0 ? (
        <pre className="tray-note-code">
          {excerpt.slice(0, 4).map((line, index) => (
            <span
              // biome-ignore lint/suspicious/noArrayIndexKey: the excerpt of a saved note never changes order
              key={index}
              data-type={line[0] === '+' ? 'add' : line[0] === '-' ? 'del' : undefined}
            >
              {line}
            </span>
          ))}
          {excerpt.length > 4 ? (
            <span className="muted">… {excerpt.length - 4} more lines</span>
          ) : null}
        </pre>
      ) : null}
      {editing ? (
        <div className="tray-note-edit">
          <textarea
            className="input textarea note-input"
            aria-label="Note for the agent"
            value={body}
            // biome-ignore lint/a11y/noAutofocus: the field opens because the person asked to edit
            autoFocus
            onChange={(event) => setBody(event.target.value)}
            onKeyDown={onKeyDown}
          />
          <div className="note-composer-actions">
            <button type="button" className="button" onClick={() => setEditing(false)}>
              Cancel
            </button>
            <button
              type="button"
              className="button"
              data-variant="primary"
              disabled={!body.trim()}
              onClick={save}
            >
              Save
            </button>
          </div>
        </div>
      ) : (
        <p className="note-body">{note.body}</p>
      )}
    </article>
  )
}
