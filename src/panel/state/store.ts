import { create } from 'zustand'
import type {
  ChangedFile,
  Checkpoint,
  Commit,
  CommitDetails,
  CompareResult,
  FileSelection,
  OpResult,
  RepoSnapshot,
  RepoState,
  SyncOperation
} from '../../shared/model'
import type { RequestInput, RequestName, RequestOutput } from '../../shared/protocol'
import { operation, request, setActiveRepoRoot } from '../lib/bridge'
import { splitPath } from '../lib/format'
import { loadPrefs, PREFS_KEY, type Prefs, savePrefs } from '../lib/prefs'
import { type Draft, decodeDraft, draftKey, EMPTY_DRAFT, loadDraft, saveDraft } from './draft'

/** Which part of a changed file goes into the next commit. */
export type Inclusion =
  | { kind: 'all' }
  | { kind: 'none' }
  | { kind: 'lines'; hash: string; lines: number[]; total: number }

export type Tab = 'changes' | 'review' | 'history'

/** What the Review tab compares the working tree with. */
export type ReviewBase = { kind: 'branch' } | { kind: 'checkpoint'; id: string }

type ReviewState = {
  base: ReviewBase
  /** Null until the first load. */
  checkpoints: Checkpoint[] | null
  /** The comparison for `base`, kept while a newer one loads. */
  result: CompareResult | null
  loading: boolean
  error: string | null
}

/** What the detail pane shows in the Changes tab. */
export type ChangesFocus = { kind: 'file'; path: string } | { kind: 'stash'; index: number } | null

export type FailedResult = Extract<OpResult, { ok: false }>

export type Dialog =
  | {
      kind: 'confirm'
      title: string
      body: string
      confirmLabel: string
      destructive?: boolean
      checkbox?: { label: string; initial?: boolean }
      onConfirm: (checked: boolean) => void | Promise<void>
    }
  | {
      kind: 'prompt'
      title: string
      label: string
      initial: string
      placeholder?: string
      hint?: string
      /** Live note under the field, such as the name git will really use. */
      preview?: (value: string) => string | null
      confirmLabel: string
      allowEmpty?: boolean
      validate?: (value: string) => string | null
      onSubmit: (value: string) => Promise<boolean>
    }
  | { kind: 'failure'; title: string; failure: FailedResult }

export type Toast = {
  id: number
  text: string
  tone: 'info' | 'success' | 'error'
  action?: { label: string; run: () => void }
}

type SyncState = { op: SyncOperation | 'publish'; text: string; percent: number | null } | null

type HistoryState = {
  commits: Commit[]
  hasMore: boolean
  loading: boolean
  query: string
  selectedSha: string | null
  details: CommitDetails | null
  detailsLoading: boolean
  detailsError: string | null
}

export type State = {
  repoState: RepoState | null
  repoError: string | null
  /** Rises on every change the worker reports, so open diffs reload. */
  revision: number
  tab: Tab
  changesFocus: ChangesFocus
  inclusions: Record<string, Inclusion>
  draft: Draft
  committing: boolean
  undoing: boolean
  /** An agent is drafting the commit message. */
  drafting: boolean
  sync: SyncState
  history: HistoryState
  review: ReviewState
  prefs: Prefs
  dialog: Dialog | null
  toasts: Toast[]
  /** Narrow layout only: whether the detail pane covers the list. */
  showDetail: boolean
}

const PAGE = 100

const initialHistory: HistoryState = {
  commits: [],
  hasMore: true,
  loading: false,
  query: '',
  selectedSha: null,
  details: null,
  detailsLoading: false,
  detailsError: null
}

const initialReview: ReviewState = {
  base: { kind: 'branch' },
  checkpoints: null,
  result: null,
  loading: false,
  error: null
}

export const useStore = create<State>(() => ({
  repoState: null,
  repoError: null,
  revision: 0,
  tab: 'changes',
  changesFocus: null,
  inclusions: {},
  draft: EMPTY_DRAFT,
  committing: false,
  undoing: false,
  drafting: false,
  sync: null,
  history: initialHistory,
  review: initialReview,
  prefs: loadPrefs(),
  dialog: null,
  toasts: [],
  showDetail: false
}))

// Keep sidebar and full-size tab preferences in sync across frames.
window.addEventListener('storage', (event) => {
  if (event.key === PREFS_KEY || event.key === null) {
    useStore.setState({ prefs: loadPrefs() })
  }
})

const set = useStore.setState
const get = useStore.getState

useStore.subscribe((state, previous) => {
  if (state.draft === previous.draft) return
  const repo = readyRepo(state)
  if (repo) saveDraft(repo.root, state.draft, repo.lastCommit?.sha ?? null)
})

// The other page (sidebar or tab) wrote the draft of this repository.
window.addEventListener('storage', (event) => {
  const repo = readyRepo()
  if (!repo || event.key !== draftKey(repo.root) || get().committing) return
  set({ draft: decodeDraft(event.newValue, repo.lastCommit?.sha ?? null) })
})

export function readyRepo(state: State = get()): RepoSnapshot | null {
  return state.repoState?.kind === 'ready' ? state.repoState.repo : null
}

// ---------- repository ----------

let refreshing: Promise<void> | null = null
let refreshAgain = false

/** Reads `repo.state`; calls that arrive while one runs fold into a single follow-up read. */
export function refresh(): Promise<void> {
  if (refreshing) {
    refreshAgain = true
    return refreshing
  }
  refreshing = (async () => {
    do {
      refreshAgain = false
      try {
        const next = await request('repo.state', {})
        applyRepoState(next)
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        const hadRepo = get().repoState !== null
        set({ repoError: message })
        if (hadRepo) toast(`Could not refresh repository: ${message}`, 'error')
      }
    } while (refreshAgain)
  })().finally(() => {
    refreshing = null
  })
  return refreshing
}

function applyRepoState(next: RepoState): void {
  const previous = readyRepo()
  const repo = next.kind === 'ready' ? next.repo : null
  const sameRepo = Boolean(previous && repo && previous.root === repo.root)
  setActiveRepoRoot(repo?.root ?? null)

  if (!sameRepo) {
    historyRequest++
    detailsRequest++
    amendRequest++
    reviewRequest++
  }

  const inclusions: Record<string, Inclusion> = {}
  for (const file of repo?.files ?? []) {
    inclusions[file.path] = (sameRepo && get().inclusions[file.path]) || { kind: 'all' }
  }

  const focus = get().changesFocus
  const focusGone =
    (focus?.kind === 'file' && !repo?.files.some((file) => file.path === focus.path)) ||
    (focus?.kind === 'stash' && (repo?.stashCount ?? 0) <= focus.index)
  const nextFocus = focusGone || !sameRepo ? null : focus
  const clearDetail = !sameRepo || (get().tab === 'changes' && nextFocus === null)

  set((state) => ({
    repoState: next,
    repoError: null,
    revision: state.revision + 1,
    inclusions,
    changesFocus: nextFocus,
    ...(clearDetail ? { showDetail: false } : {}),
    ...(sameRepo
      ? {}
      : {
          history: initialHistory,
          review: initialReview,
          draft: repo ? loadDraft(repo.root, repo.lastCommit?.sha ?? null) : EMPTY_DRAFT,
          dialog: null,
          sync: null,
          committing: false,
          undoing: false,
          drafting: false
        })
  }))

  if (!get().changesFocus && repo?.files[0] && get().tab === 'changes' && !get().showDetail) {
    set({ changesFocus: { kind: 'file', path: repo.files[0].path } })
  }
  const headMoved = previous?.lastCommit?.sha !== repo?.lastCommit?.sha
  // A push moves the upstream, not HEAD: the "not pushed" marks change with the count ahead.
  const upstreamMoved = upstreamKey(previous) !== upstreamKey(repo)
  const historyActive = get().tab === 'history' || get().history.commits.length > 0
  if (repo && historyActive && (headMoved || upstreamMoved || !sameRepo)) {
    void loadHistory(true)
  }
  if (repo && get().tab === 'review') void loadReview()
}

function upstreamKey(repo: RepoSnapshot | null): string {
  const upstream = repo?.head.kind === 'branch' ? repo.head.upstream : null
  return upstream ? `${upstream.name}\0${upstream.ahead}` : ''
}

// ---------- preferences and navigation ----------

export function updatePrefs(patch: Partial<Prefs>): void {
  const prefs = { ...get().prefs, ...patch }
  savePrefs(prefs)
  set({ prefs })
}

export function setTab(tab: Tab): void {
  set({ tab, showDetail: false })
  if (tab === 'history' && get().history.commits.length === 0) void loadHistory(true)
  if (tab === 'review') void loadReview()
}

export function focusChanges(focus: ChangesFocus, showDetail = focus !== null): void {
  set({ changesFocus: focus, showDetail: focus !== null && showDetail })
}

export function closeDetail(): void {
  set({ showDetail: false })
}

// ---------- toasts and dialogs ----------

let toastId = 0

export function toast(text: string, tone: Toast['tone'] = 'info', action?: Toast['action']): void {
  const id = ++toastId
  set((state) => ({
    toasts: [...state.toasts.slice(-2), { id, text, tone, ...(action ? { action } : {}) }]
  }))
}

export function dismissToast(id: number): void {
  set((state) => ({ toasts: state.toasts.filter((item) => item.id !== id) }))
}

export function openDialog(dialog: Dialog): void {
  set({ dialog })
}

export function closeDialog(): void {
  set({ dialog: null })
}

export function showFailure(title: string, failure: FailedResult): void {
  set({ dialog: { kind: 'failure', title, failure } })
}

type OpRequest = {
  [K in RequestName]: RequestOutput<K> extends OpResult<infer _T> ? K : never
}[RequestName]

/**
 * Runs a mutating request: on failure it opens the failure dialog, on success it shows
 * `success` as a toast. The worker reports the change itself, so the repo refreshes anyway.
 */
export async function run<K extends OpRequest>(
  name: K,
  input: RequestInput<K>,
  { title, success }: { title: string; success?: string }
): Promise<boolean> {
  const result = (await operation(name, input)) as OpResult<unknown>
  if (!result.ok) {
    showFailure(title, result)
    void refresh()
    return false
  }
  if (result.message ?? success) toast(result.message ?? success ?? '', 'success')
  void refresh()
  return true
}

// ---------- changes and commits ----------

export function setInclusion(path: string, inclusion: Inclusion): void {
  set((state) => ({ inclusions: { ...state.inclusions, [path]: inclusion } }))
}

export function setInclusions(updates: Record<string, Inclusion>): void {
  set((state) => ({ inclusions: { ...state.inclusions, ...updates } }))
}

export function setAllIncluded(included: boolean): void {
  set((state) => ({
    inclusions: Object.fromEntries(
      Object.keys(state.inclusions).map((path) => [
        path,
        included ? { kind: 'all' } : { kind: 'none' }
      ])
    )
  }))
}

export function includedFiles(state: State = get()): FileSelection[] {
  const repo = readyRepo(state)
  if (!repo) return []
  const selections: FileSelection[] = []
  for (const file of repo.files) {
    const inclusion = state.inclusions[file.path] ?? { kind: 'all' }
    if (inclusion.kind === 'none') continue
    if (inclusion.kind === 'lines' && inclusion.lines.length === 0) continue
    selections.push({
      path: file.path,
      ...(file.oldPath ? { oldPath: file.oldPath } : {}),
      kind: file.kind,
      selection:
        inclusion.kind === 'lines'
          ? { kind: 'lines', hash: inclusion.hash, lines: inclusion.lines }
          : { kind: 'all' }
    })
  }
  return selections
}

export function setDraft(patch: Partial<State['draft']>): void {
  set((state) => ({ draft: { ...state.draft, ...patch } }))
}

let amendRequest = 0

export async function toggleAmend(amend: boolean): Promise<void> {
  const ticket = ++amendRequest
  const { draft } = get()
  const root = readyRepo()?.root ?? null
  setDraft({ amend })
  if (amend && !draft.summary.trim() && !draft.description.trim()) {
    try {
      const message = await request('commit.lastMessage', {})
      const current = get()
      if (
        ticket !== amendRequest ||
        readyRepo()?.root !== root ||
        !current.draft.amend ||
        current.draft.summary.trim() ||
        current.draft.description.trim()
      ) {
        return
      }
      setDraft(message)
    } catch (error) {
      toast(error instanceof Error ? error.message : String(error), 'error')
    }
  }
}

export async function commit(): Promise<void> {
  const state = get()
  const repo = readyRepo(state)
  const files = includedFiles(state)
  const { summary, description, amend } = state.draft
  if (!repo || state.committing || !summary.trim() || (files.length === 0 && !amend)) return

  const root = repo.root
  const committedPaths = new Set(files.map((file) => file.path))
  set({ committing: true })
  const result = await operation('commit.create', {
    summary: summary.trim(),
    description: description.trim(),
    amend,
    files
  })
  if (readyRepo()?.root !== root) {
    set({ committing: false })
    return
  }
  set({ committing: false })
  if (!result.ok) {
    showFailure(amend ? 'Could not amend the commit' : 'Could not commit', result)
    void refresh()
    return
  }
  // Keep unchecked files excluded for the next commit; reset only the files that went into this one.
  set((current) => ({
    draft: EMPTY_DRAFT,
    inclusions: Object.fromEntries(
      Object.entries(current.inclusions).map(([path, inc]): [string, Inclusion] => [
        path,
        committedPaths.has(path) ? { kind: 'all' } : inc
      ])
    )
  }))
  toast(`${amend ? 'Amended' : 'Committed'} “${summary.trim()}”`, 'success')
  await refresh()
}

export async function undoCommit(): Promise<void> {
  const root = readyRepo()?.root ?? null
  if (!root || get().undoing || get().committing) return
  set({ undoing: true })
  const result = await operation('commit.undo', {})
  if (readyRepo()?.root !== root) {
    set({ undoing: false })
    return
  }
  set({ undoing: false })
  if (!result.ok) {
    showFailure('Could not undo the commit', result)
    void refresh()
    return
  }
  set({ draft: { ...result.value, amend: false }, tab: 'changes' })
  toast('Commit undone: its changes are back in Changes', 'info')
  await refresh()
}

export async function draftMessage(): Promise<void> {
  const state = get()
  const root = readyRepo(state)?.root ?? null
  const files = includedFiles(state)
  if (state.drafting || !root) return
  if (files.length === 0) {
    toast('Include at least one file to describe', 'error')
    return
  }
  const previous = { summary: state.draft.summary, description: state.draft.description }
  set({ drafting: true })
  const result = await operation('ai.commitMessage', { files })
  if (readyRepo()?.root !== root) {
    set({ drafting: false })
    return
  }
  set({ drafting: false })
  if (!result.ok) {
    if (result.message !== 'Stopped.') showFailure('Could not draft the commit message', result)
    return
  }
  const { summary, description, agent } = result.value
  setDraft({ summary, description })
  const hadDraft = previous.summary.trim() || previous.description.trim()
  toast(
    `Drafted with ${agent}`,
    'success',
    hadDraft
      ? {
          label: 'Restore mine',
          run: () => {
            if (readyRepo()?.root === root) setDraft(previous)
          }
        }
      : undefined
  )
}

export function stopDrafting(): void {
  void request('ai.cancel', {}).catch(() => {})
}

export function changedFile(path: string): ChangedFile | undefined {
  return readyRepo()?.files.find((file) => file.path === path)
}

/** A toast action that puts back what a discard removed. */
function undoDiscard(checkpoint: string, paths: string[]): Toast['action'] {
  return {
    label: 'Undo',
    run: () =>
      void run(
        'checkpoint.restore',
        { id: checkpoint, paths },
        { title: 'Could not undo the discard', success: 'Changes restored' }
      )
  }
}

export async function discardFiles(files: ChangedFile[]): Promise<void> {
  const result = await operation('changes.discard', {
    files: files.map(({ path, oldPath, kind }) => ({ path, kind, ...(oldPath ? { oldPath } : {}) }))
  })
  if (!result.ok) {
    showFailure('Could not discard the changes', result)
    void refresh()
    return
  }
  const only = files.length === 1 ? files[0] : undefined
  toast(
    only
      ? `Discarded changes in ${splitPath(only.path).name}`
      : `Discarded changes in ${files.length} files`,
    'success',
    undoDiscard(
      result.value.checkpoint,
      // A rename comes back only when its old path goes away again.
      files.flatMap((file) => (file.oldPath ? [file.path, file.oldPath] : [file.path]))
    )
  )
  void refresh()
}

export async function discardLines(
  file: ChangedFile,
  hash: string,
  lines: number[]
): Promise<void> {
  const result = await operation('changes.discardLines', { file, hash, lines })
  if (!result.ok) {
    showFailure('Could not discard the lines', result)
    void refresh()
    return
  }
  if (result.value) {
    toast(
      `Discarded ${lines.length === 1 ? '1 line' : `${lines.length} lines`} in ${splitPath(file.path).name}`,
      'success',
      undoDiscard(result.value.checkpoint, [file.path])
    )
  }
  void refresh()
}

/** Discards one file at once, because Undo brings it back. Several files ask first. */
export function promptDiscardFiles(files: ChangedFile[]): void {
  if (files.length === 0) return
  if (files.length === 1) {
    void discardFiles(files)
    return
  }
  openDialog({
    kind: 'confirm',
    title: `Discard changes in ${files.length} files?`,
    body: 'Every change in these files goes away, and new files are deleted. Wake saves a checkpoint first, so you can undo this from the Review tab.',
    confirmLabel: 'Discard changes',
    destructive: true,
    onConfirm: () => discardFiles(files)
  })
}

// ---------- sync ----------

export async function sync(op: SyncOperation, force = false): Promise<void> {
  const root = readyRepo()?.root ?? null
  if (!root || get().sync) return
  set({ sync: { op, text: '', percent: null } })
  const result = await operation('sync.run', { op, force })
  if (readyRepo()?.root !== root) return
  set({ sync: null })
  if (!result.ok) {
    showFailure(SYNC_FAILURE[op], result)
  } else if (op !== 'fetch' || result.message) {
    toast(result.message ?? SYNC_DONE[op], 'success')
  }
  await refresh()
}

export async function publish(): Promise<void> {
  const root = readyRepo()?.root ?? null
  if (!root || get().sync) return
  set({ sync: { op: 'publish', text: '', percent: null } })
  const result = await operation('sync.publish', {})
  if (readyRepo()?.root !== root) return
  set({ sync: null })
  if (!result.ok) showFailure('Could not publish the branch', result)
  else toast(result.message ?? 'Branch published', 'success')
  await refresh()
}

export function setSyncProgress(text: string, percent: number | null): void {
  set((state) => (state.sync ? { sync: { op: state.sync.op, text, percent } } : {}))
}

const SYNC_FAILURE: Record<SyncOperation, string> = {
  fetch: 'Could not fetch',
  pull: 'Could not pull',
  push: 'Could not push'
}

const SYNC_DONE: Record<SyncOperation, string> = {
  fetch: 'Fetched',
  pull: 'Pulled the latest changes',
  push: 'Pushed'
}

// ---------- history ----------

let historyRequest = 0

export async function loadHistory(reset: boolean): Promise<void> {
  const current = get().history
  if (!reset && (current.loading || !current.hasMore)) return
  const ticket = ++historyRequest
  const skip = reset ? 0 : current.commits.length
  set((state) => ({ history: { ...state.history, loading: true } }))
  try {
    const query = get().history.query.trim()
    const page = await request('history.log', { skip, limit: PAGE, ...(query ? { query } : {}) })
    if (ticket !== historyRequest) return
    set((state) => {
      const commits = reset ? page.commits : [...state.history.commits, ...page.commits]
      const fresh = commits.find((item) => item.sha === state.history.selectedSha)
      const details = state.history.details
      const sameDetails = details && fresh && details.commit.sha === fresh.sha ? details : null
      // Keep an explicitly selected commit (e.g. opened from a review note) even if outside page 1.
      const keepSelected =
        !fresh &&
        state.history.selectedSha !== null &&
        (state.history.detailsLoading ||
          state.history.details?.commit.sha === state.history.selectedSha)
      return {
        history: {
          ...state.history,
          commits,
          hasMore: page.hasMore,
          loading: false,
          ...(fresh
            ? // The open commit keeps its files; only its push state can have changed.
              {
                details: sameDetails
                  ? { ...sameDetails, commit: { ...sameDetails.commit, unpushed: fresh.unpushed } }
                  : details
              }
            : keepSelected
              ? {}
              : { selectedSha: null, details: null, detailsError: null })
        }
      }
    })
    const { selectedSha, commits } = get().history
    if (!selectedSha && commits[0] && !get().showDetail) void selectCommit(commits[0].sha, false)
  } catch (error) {
    if (ticket !== historyRequest) return
    set((state) => ({ history: { ...state.history, loading: false, hasMore: false } }))
    toast(error instanceof Error ? error.message : String(error), 'error')
  }
}

export function setHistoryQuery(query: string): void {
  set((state) => ({ history: { ...state.history, query } }))
}

let detailsRequest = 0

export async function selectCommit(sha: string, showDetail = true): Promise<void> {
  const ticket = ++detailsRequest
  set((state) => ({
    showDetail,
    history: { ...state.history, selectedSha: sha, detailsLoading: true, detailsError: null }
  }))
  try {
    const details = await request('history.details', { sha })
    if (ticket !== detailsRequest) return
    set((state) => ({
      history: { ...state.history, details, detailsLoading: false, detailsError: null }
    }))
  } catch (error) {
    if (ticket !== detailsRequest) return
    const message = error instanceof Error ? error.message : String(error)
    set((state) => ({
      history: { ...state.history, detailsLoading: false, details: null, detailsError: message }
    }))
    toast(message, 'error')
  }
}

// ---------- review ----------

let reviewRequest = 0

function compareBase(base: ReviewBase) {
  return base.kind === 'branch'
    ? ({ kind: 'branch' } as const)
    : ({ kind: 'rev', rev: base.id } as const)
}

/** Reads the checkpoints and the comparison of the Review tab. The last answer stays on screen
 *  while the new one loads. */
export async function loadReview(): Promise<void> {
  const ticket = ++reviewRequest
  set((state) => ({ review: { ...state.review, loading: true } }))
  try {
    const checkpoints = await request('checkpoint.list', {})
    if (ticket !== reviewRequest) return
    let { base } = get().review
    if (base.kind === 'checkpoint') {
      const id = base.id
      if (!checkpoints.some((item) => item.id === id)) base = { kind: 'branch' }
    }
    const result = await request('compare.files', { base: compareBase(base) })
    if (ticket !== reviewRequest) return
    set({ review: { base, checkpoints, result, loading: false, error: null } })
  } catch (error) {
    if (ticket !== reviewRequest) return
    const message = error instanceof Error ? error.message : String(error)
    set((state) => ({ review: { ...state.review, loading: false, error: message } }))
  }
}

export function setReviewBase(base: ReviewBase, showDetail = true): void {
  set((state) => ({ showDetail, review: { ...state.review, base, result: null, error: null } }))
  void loadReview()
}

/** Opens the Review tab on the newest checkpoint of an agent turn. */
export async function reviewLastTurn(): Promise<void> {
  const root = readyRepo()?.root ?? null
  let checkpoints: Checkpoint[]
  try {
    checkpoints = await request('checkpoint.list', {})
  } catch (error) {
    toast(error instanceof Error ? error.message : String(error), 'error')
    return
  }
  if (readyRepo()?.root !== root) return
  const turn = checkpoints.find((checkpoint) => checkpoint.kind === 'agent')
  if (!turn) {
    toast('No agent turn to review yet: Wake saves a checkpoint when an agent starts to work')
    return
  }
  set({ tab: 'review' })
  setReviewBase({ kind: 'checkpoint', id: turn.id })
}

export async function saveCheckpoint(): Promise<void> {
  const result = await operation('checkpoint.create', {})
  if (!result.ok) {
    showFailure('Could not save a checkpoint', result)
    return
  }
  toast('Checkpoint saved', 'success')
  await loadReview()
}

/** Puts the working tree, or only `paths`, back to a checkpoint, and offers to undo that. */
export async function restoreCheckpoint(checkpoint: Checkpoint, paths?: string[]): Promise<void> {
  const result = await operation('checkpoint.restore', {
    id: checkpoint.id,
    ...(paths ? { paths } : {})
  })
  if (!result.ok) {
    showFailure('Could not restore the checkpoint', result)
    void refresh()
    return
  }
  const before = result.value.checkpoint
  toast(
    paths
      ? `Restored ${paths.length === 1 ? splitPath(paths[0] ?? '').name : `${paths.length} files`}`
      : 'Working tree restored',
    'success',
    {
      label: 'Undo',
      run: () =>
        void run(
          'checkpoint.restore',
          { id: before, ...(paths ? { paths } : {}) },
          { title: 'Could not undo the restore', success: 'Restore undone' }
        )
    }
  )
  await refresh()
}
