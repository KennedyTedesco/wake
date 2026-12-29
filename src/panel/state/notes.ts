// Review notes: what the person wants an agent to change, pinned to lines or to a whole file.
// They live in localStorage per repository: Orca keeps it per plugin, so the sidebar and the tab
// share it, and a restart keeps it.
import { create } from 'zustand'
import { toast } from './store'

/** Which diff a note was written on. */
export type NoteSource =
  | { kind: 'working' }
  | { kind: 'commit'; sha: string; shortSha: string }
  | { kind: 'stash'; index: number; sha?: string }
  /** A comparison of the Review tab: `base` against the working tree. */
  | { kind: 'range'; base: string; of: 'branch' | 'checkpoint'; label: string }

export type LineAnchor = {
  kind: 'lines'
  /** `old` numbers lines as they were before the change (removed lines), `new` as they are now. */
  side: 'old' | 'new'
  start: number
  end: number
  /** The text of those lines, so the agent finds them after the file moves on. */
  excerpt: string[]
}

export type NoteAnchor = { kind: 'file' } | LineAnchor

export type ReviewNote = {
  id: string
  source: NoteSource
  path: string
  anchor: NoteAnchor
  body: string
  createdAt: number
}

export type NoteDraft = {
  /** Set when the draft edits a note that already exists. */
  id: string | null
  source: NoteSource
  path: string
  anchor: NoteAnchor
  body: string
}

export type NoteJump = {
  source: NoteSource
  path: string
  side?: 'old' | 'new'
  line?: number
  nonce: number
}

const KEY_PREFIX = 'wake.notes:'
const MAX_EXCERPT_LINES = 30

function storageKey(root: string): string {
  return `${KEY_PREFIX}${root}`
}

type NotesState = {
  root: string | null
  notes: ReviewNote[]
  draft: NoteDraft | null
  /** Whether the list of notes, with the send controls, is open. */
  trayOpen: boolean
  /** Pending deep-link jump from the notes tray into a specific file and line. */
  jumpTarget: NoteJump | null
}

function readRepo(root: string): ReviewNote[] {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(storageKey(root)) ?? '[]')
    return Array.isArray(stored) ? (stored as ReviewNote[]) : []
  } catch {
    return []
  }
}

function writeRepo(root: string, notes: ReviewNote[]): void {
  try {
    const key = storageKey(root)
    if (notes.length === 0) localStorage.removeItem(key)
    else localStorage.setItem(key, JSON.stringify(notes))
  } catch {
    toast('Could not persist review notes: browser storage is full', 'error')
  }
}

export const useNotes = create<NotesState>(() => ({
  root: null,
  notes: [],
  draft: null,
  trayOpen: false,
  jumpTarget: null
}))

// The sidebar and the tab can be open at once: a note written in one shows in the other.
window.addEventListener('storage', (event) => {
  const { root } = useNotes.getState()
  if (!root) return
  if (event.key === null || event.key === storageKey(root)) {
    useNotes.setState({ notes: readRepo(root) })
  }
})

const set = useNotes.setState
const get = useNotes.getState

function save(notes: ReviewNote[]): void {
  const { root } = get()
  set({ notes })
  if (root) writeRepo(root, notes)
}

/** Loads the notes of the repository the panel shows. */
export function openNotes(root: string): void {
  if (get().root === root) return
  set({ root, notes: readRepo(root), draft: null, trayOpen: false, jumpTarget: null })
}

export function closeNotes(): void {
  if (get().root === null) return
  set({ root: null, notes: [], draft: null, trayOpen: false, jumpTarget: null })
}

export function setTrayOpen(open: boolean): void {
  set({ trayOpen: open })
}

let jumpNonce = 0

export function requestNoteJump(note: ReviewNote): void {
  set({
    jumpTarget: {
      source: note.source,
      path: note.path,
      ...(note.anchor.kind === 'lines' ? { side: note.anchor.side, line: note.anchor.start } : {}),
      nonce: ++jumpNonce
    }
  })
}

export function clearNoteJump(nonce: number): void {
  if (get().jumpTarget?.nonce === nonce) set({ jumpTarget: null })
}

/** Puts notes back after an undo, only if the same repository is still open. */
export function restoreNotes(restored: readonly ReviewNote[], targetRoot?: string): void {
  const { root, notes } = get()
  if (!root || (targetRoot && root !== targetRoot)) return
  const ids = new Set(notes.map((note) => note.id))
  save([...restored.filter((note) => !ids.has(note.id)), ...notes])
}

export function sourceKey(source: NoteSource): string {
  switch (source.kind) {
    case 'working':
      return 'working'
    case 'commit':
      return `commit:${source.sha}`
    case 'stash':
      return source.sha ? `stash:${source.sha}` : `stash:${source.index}`
    case 'range':
      return `range:${source.base}`
  }
}

function trimAnchor(anchor: NoteAnchor): NoteAnchor {
  if (anchor.kind !== 'lines' || anchor.excerpt.length <= MAX_EXCERPT_LINES) return anchor
  return { ...anchor, excerpt: anchor.excerpt.slice(0, MAX_EXCERPT_LINES) }
}

export function startDraft(draft: Omit<NoteDraft, 'id' | 'body'>): void {
  set({ draft: { ...draft, anchor: trimAnchor(draft.anchor), id: null, body: '' } })
}

export function setDraftBody(body: string): void {
  set((state) => (state.draft ? { draft: { ...state.draft, body } } : {}))
}

export function editNote(id: string): void {
  const note = get().notes.find((item) => item.id === id)
  if (note)
    set({
      draft: {
        id: note.id,
        source: note.source,
        path: note.path,
        anchor: note.anchor,
        body: note.body
      }
    })
}

export function cancelDraft(): void {
  set({ draft: null })
}

export function saveDraft(body?: string): void {
  const { draft, notes } = get()
  if (!draft) return
  const text = (body ?? draft.body).trim()
  if (!text) return
  const exists = draft.id !== null && notes.some((note) => note.id === draft.id)
  const next = exists
    ? notes.map((note) => (note.id === draft.id ? { ...note, body: text } : note))
    : [
        ...notes,
        {
          id: draft.id ?? crypto.randomUUID(),
          source: draft.source,
          path: draft.path,
          anchor: trimAnchor(draft.anchor),
          body: text,
          createdAt: Date.now()
        }
      ]
  set({ draft: null })
  save(next)
}

export function deleteNote(id: string): void {
  const { draft, notes, root } = get()
  const removed = notes.find((note) => note.id === id)
  if (draft?.id === id) set({ draft: null })
  save(notes.filter((note) => note.id !== id))
  if (removed && root) {
    toast('Note removed', 'info', {
      label: 'Undo',
      run: () => restoreNotes([removed], root)
    })
  }
}

export function updateNote(id: string, body: string): void {
  const text = body.trim()
  if (!text) return
  save(get().notes.map((note) => (note.id === id ? { ...note, body: text } : note)))
}

export function removeNotes(ids: readonly string[]): void {
  const gone = new Set(ids)
  save(get().notes.filter((note) => !gone.has(note.id)))
}

/** The notes of one file in one diff, in line order. */
export function notesFor(
  notes: readonly ReviewNote[],
  source: NoteSource,
  path: string
): ReviewNote[] {
  const key = sourceKey(source)
  return notes
    .filter((note) => note.path === path && sourceKey(note.source) === key)
    .sort(
      (a, b) =>
        (a.anchor.kind === 'lines' ? a.anchor.start : 0) -
        (b.anchor.kind === 'lines' ? b.anchor.start : 0)
    )
}

export type NoteGroup = { key: string; source: NoteSource; path: string; notes: ReviewNote[] }

/** Notes by file, files in the order they got their first note, each file's notes in line order. */
export function groupNotes(notes: readonly ReviewNote[]): NoteGroup[] {
  const groups = new Map<string, NoteGroup>()
  for (const note of notes) {
    const key = `${sourceKey(note.source)}\0${note.path}`
    if (!groups.has(key))
      groups.set(key, {
        key,
        source: note.source,
        path: note.path,
        notes: notesFor(notes, note.source, note.path)
      })
  }
  return [...groups.values()]
}
