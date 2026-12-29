import {
  ArrowLeft,
  FileDiff,
  FolderX,
  GitBranch,
  GitCompareArrows,
  History,
  MessageSquareText,
  PanelLeftClose,
  PanelLeftOpen,
  Server
} from 'lucide-react'
import {
  type PointerEvent as ReactPointerEvent,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState
} from 'react'
import type { RepoSnapshot } from '../shared/model'
import { onWorkerEvent, operation } from './lib/bridge'
import { IS_MAC, modShortcut } from './lib/format'
import { surface } from './lib/surface'
import {
  cancelDraft as cancelNoteDraft,
  closeNotes,
  openNotes,
  setTrayOpen,
  useNotes
} from './state/notes'
import {
  closeDetail,
  refresh,
  setSyncProgress,
  setTab,
  type Tab,
  updatePrefs,
  useStore
} from './state/store'
import { openViewed } from './state/viewed'
import { DialogHost } from './ui/DialogHost'
import { closeMenu, isMenuOpen, MenuHost } from './ui/Menu'
import { Toasts } from './ui/Toasts'
import { TooltipHost } from './ui/Tooltip'
import { ChangesDetail } from './views/ChangesDetail'
import { ChangesList } from './views/ChangesList'
import { CommitView } from './views/CommitView'
import { HistoryList } from './views/HistoryList'
import { NotesButton, NotesTray } from './views/NotesTray'
import { Palette } from './views/Palette'
import { ReviewDetail } from './views/ReviewDetail'
import { ReviewList } from './views/ReviewList'
import { Toolbar } from './views/Toolbar'

// Below this width the list and the diff take turns instead of sitting side by side.
const WIDE_LAYOUT_MIN = 680
// Dock the notes tray alongside the diff only when enough room remains for code.
const DOCK_NOTES_MIN = 1060
const DOCK_NOTES_COLLAPSED_MIN = 820
const SIDEBAR_MIN = 220

export function App() {
  useEffect(() => {
    void refresh()
    const offChanged = onWorkerEvent('repo.changed', () => void refresh())
    const offProgress = onWorkerEvent('sync.progress', ({ text, percent }) =>
      setSyncProgress(text, percent)
    )
    const onFocus = () => void refresh()
    window.addEventListener('focus', onFocus)
    return () => {
      offChanged()
      offProgress()
      window.removeEventListener('focus', onFocus)
    }
  }, [])

  const repoState = useStore((state) => state.repoState)
  const repoError = useStore((state) => state.repoError)

  useEffect(() => {
    if (repoState?.kind === 'ready') openNotes(repoState.repo.root)
    else if (repoState !== null) closeNotes()
    if (repoState !== null) openViewed(repoState.kind === 'ready' ? repoState.repo.root : null)
  }, [repoState])

  // Allow Escape to return to the terminal in full-size tab even when no repo is open.
  useEffect(() => {
    if (surface !== 'tab' || repoState?.kind === 'ready') return
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return
      if (useStore.getState().dialog || isMenuOpen()) return
      event.preventDefault()
      void operation('view.backToTerminal', {})
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [repoState?.kind])

  let content: React.ReactNode
  if (!repoState) {
    content = repoError ? (
      <Notice icon={<FolderX size={28} />} title="Wake could not start" body={repoError} />
    ) : (
      <div className="notice">
        <span className="spinner" />
      </div>
    )
  } else {
    switch (repoState.kind) {
      case 'no-workspace':
        content = (
          <Notice
            icon={<GitBranch size={28} />}
            title="No workspace open"
            body="Open a workspace in Orca to see its changes, history and branches here."
          />
        )
        break
      case 'unsupported-host':
        content = (
          <Notice
            icon={<Server size={28} />}
            title={`${repoState.workspaceName} runs on another machine`}
            body="Wake works with workspaces on this computer for now. Use Orca's Source Control for remote workspaces."
          />
        )
        break
      case 'not-a-repo':
        content = (
          <Notice
            icon={<FolderX size={28} />}
            title={`${repoState.workspaceName} is not a Git repository`}
            body={repoState.path}
          />
        )
        break
      case 'ready':
        content = <Shell key={repoState.repo.root} repo={repoState.repo} />
        break
    }
  }

  return (
    <>
      {content}
      <MenuHost />
      <DialogHost />
      <Toasts />
      <TooltipHost />
    </>
  )
}

const TABS: readonly { id: Tab; label: string; icon: typeof History }[] = [
  { id: 'changes', label: 'Changes', icon: FileDiff },
  { id: 'review', label: 'Review', icon: GitCompareArrows },
  { id: 'history', label: 'History', icon: History }
]

function Notice({ icon, title, body }: { icon: React.ReactNode; title: string; body: string }) {
  return (
    <div className="notice">
      <span className="notice-icon">{icon}</span>
      <h2>{title}</h2>
      <p className="muted">{body}</p>
    </div>
  )
}

function useContainerWidth(element: React.RefObject<HTMLElement | null>): number {
  const [width, setWidth] = useState<number>(() =>
    typeof window !== 'undefined' ? window.innerWidth : 1024
  )
  useLayoutEffect(() => {
    const node = element.current
    if (!node) return
    setWidth(node.clientWidth)
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setWidth(entry.contentRect.width)
    })
    observer.observe(node)
    return () => observer.disconnect()
  }, [element])
  return width
}

function Shell({ repo }: { repo: RepoSnapshot }) {
  const tab = useStore((state) => state.tab)
  const showDetail = useStore((state) => state.showDetail)
  const sidebarWidth = useStore((state) => state.prefs.sidebarWidth)
  const sidebarCollapsed = useStore((state) => state.prefs.sidebarCollapsed)
  const [branchesOpen, setBranchesOpen] = useState(false)
  const [paletteOpen, setPaletteOpen] = useState(false)
  const openBranches = useCallback(() => setBranchesOpen(true), [])
  const closePalette = useCallback(() => setPaletteOpen(false), [])
  const main = useRef<HTMLDivElement>(null)
  const width = useContainerWidth(main)
  const wide = width >= WIDE_LAYOUT_MIN
  // The narrow layout already shows the list and the diff in turns, so only wide folds the list.
  const collapsed = wide && sidebarCollapsed
  const dockNotes =
    wide && (collapsed ? width >= DOCK_NOTES_COLLAPSED_MIN : width >= DOCK_NOTES_MIN)

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      // The palette is a modal dialog: it takes Escape and every other key itself.
      if (event.defaultPrevented || paletteOpen) return
      const target = event.target
      const inEditable =
        target instanceof HTMLElement &&
        Boolean(target.closest('input, textarea, select, [contenteditable]'))

      if (event.key === 'Escape') {
        if (useStore.getState().dialog) return
        if (isMenuOpen()) {
          event.preventDefault()
          closeMenu(true)
          return
        }
        if (branchesOpen) {
          event.preventDefault()
          setBranchesOpen(false)
          return
        }
        if (useNotes.getState().draft) {
          event.preventDefault()
          cancelNoteDraft()
          return
        }
        if (useNotes.getState().trayOpen) {
          event.preventDefault()
          setTrayOpen(false)
          return
        }
        if (inEditable) return
        if (!wide && useStore.getState().showDetail) {
          event.preventDefault()
          closeDetail()
          return
        }
        if (surface === 'tab') {
          void operation('view.backToTerminal', {})
        }
        return
      }

      if (useStore.getState().dialog || isMenuOpen()) return

      const mod = IS_MAC ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey
      if (mod && !event.altKey && !event.shiftKey) {
        const numbered = TABS[Number(event.key) - 1]
        if (numbered) {
          event.preventDefault()
          setTab(numbered.id)
          return
        }
        if (event.key.toLowerCase() === 'b') {
          event.preventDefault()
          setBranchesOpen((open) => !open)
          return
        }
        if (event.key.toLowerCase() === 'k') {
          event.preventDefault()
          setBranchesOpen(false)
          setPaletteOpen(true)
          return
        }
        if (event.key === '\\' && wide) {
          event.preventDefault()
          updatePrefs({ sidebarCollapsed: !useStore.getState().prefs.sidebarCollapsed })
          return
        }
      }
      if (mod && event.shiftKey && !event.altKey && event.key.toLowerCase() === 'n') {
        event.preventDefault()
        setTrayOpen(!useNotes.getState().trayOpen)
        return
      }
      if (event.key === '/' && !mod && !event.altKey && !inEditable && !branchesOpen) {
        const search = main.current?.querySelector<HTMLInputElement>('.sidebar .search-input')
        if (search && search.offsetParent !== null) {
          event.preventDefault()
          search.focus()
          search.select()
        }
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [branchesOpen, paletteOpen, wide])

  const back = wide ? null : (
    <button
      type="button"
      className="icon-button back"
      aria-label="Back to the list"
      data-tip="Back to the list (Esc)"
      onClick={closeDetail}
    >
      <ArrowLeft size={15} />
    </button>
  )
  const conflicted = repo.files.some((file) => file.kind === 'conflicted')

  return (
    <div className="app">
      <Toolbar
        repo={repo}
        branchesOpen={branchesOpen}
        setBranchesOpen={setBranchesOpen}
        onOpenPalette={() => setPaletteOpen(true)}
      />
      {paletteOpen ? (
        <Palette repo={repo} onClose={closePalette} openBranches={openBranches} />
      ) : null}
      <div
        ref={main}
        className="main"
        data-layout={wide ? 'wide' : 'narrow'}
        data-detail={(!wide && showDetail) || undefined}
        data-dock-notes={dockNotes || undefined}
      >
        {collapsed ? (
          <Rail tab={tab} changes={repo.files.length} conflicted={conflicted} />
        ) : (
          <aside className="sidebar" style={wide ? { inlineSize: sidebarWidth } : undefined}>
            <div className="tabs">
              <div
                className="tablist"
                role="tablist"
                aria-label="Repository views"
                onKeyDown={(event) => {
                  if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
                  event.preventDefault()
                  const step = event.key === 'ArrowRight' ? 1 : -1
                  const index = TABS.findIndex((item) => item.id === tab)
                  const next = TABS[(index + step + TABS.length) % TABS.length]
                  if (!next) return
                  setTab(next.id)
                  document.getElementById(`tab-${next.id}`)?.focus()
                }}
              >
                {TABS.map((item, index) => (
                  <button
                    key={item.id}
                    type="button"
                    id={`tab-${item.id}`}
                    role="tab"
                    className="tab"
                    aria-selected={tab === item.id}
                    aria-controls={`panel-${item.id}`}
                    tabIndex={tab === item.id ? 0 : -1}
                    data-tip={`${item.label} (${modShortcut(`⌘${index + 1}`, `Ctrl+${index + 1}`)})`}
                    onClick={() => setTab(item.id)}
                  >
                    <span className="tab-label">{item.label}</span>
                    {item.id === 'changes' && repo.files.length > 0 ? (
                      <span className="count" data-tone={conflicted ? 'warning' : undefined}>
                        {repo.files.length}
                      </span>
                    ) : null}
                  </button>
                ))}
              </div>
              <NotesButton />
              {wide ? (
                <button
                  type="button"
                  className="icon-button tabs-action"
                  data-tip={`Hide the list (${modShortcut('⌘\\', 'Ctrl+\\')})`}
                  aria-label="Hide the list"
                  onClick={() => updatePrefs({ sidebarCollapsed: true })}
                >
                  <PanelLeftClose size={15} />
                </button>
              ) : null}
            </div>
            <div
              id={`panel-${tab}`}
              role="tabpanel"
              aria-labelledby={`tab-${tab}`}
              className="tab-panel"
            >
              {tab === 'changes' ? (
                <ChangesList repo={repo} narrow={!wide} />
              ) : tab === 'review' ? (
                <ReviewList repo={repo} narrow={!wide} />
              ) : (
                <HistoryList repo={repo} />
              )}
            </div>
          </aside>
        )}
        {wide && !collapsed ? <Resizer width={sidebarWidth} container={main} /> : null}
        <section className="detail">
          {tab === 'changes' ? (
            <ChangesDetail repo={repo} leading={back} />
          ) : tab === 'review' ? (
            <ReviewDetail repo={repo} leading={back} />
          ) : (
            <CommitView repo={repo} leading={back} />
          )}
        </section>
        <NotesTray dock={dockNotes} />
      </div>
    </div>
  )
}

function Resizer({
  width,
  container
}: {
  width: number
  container: React.RefObject<HTMLElement | null>
}) {
  const maxWidth = () =>
    Math.max(SIDEBAR_MIN, Math.round((container.current?.clientWidth ?? 900) * 0.6))

  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    event.preventDefault()
    const handle = event.currentTarget
    handle.setPointerCapture(event.pointerId)
    const startX = event.clientX
    const max = maxWidth()
    const onMove = (move: PointerEvent) => {
      const next = width + move.clientX - startX
      // Dragging the list well under its smallest width folds it, as in VS Code.
      if (next < SIDEBAR_MIN / 2) {
        updatePrefs({ sidebarCollapsed: true })
        return
      }
      updatePrefs({ sidebarWidth: Math.round(Math.max(SIDEBAR_MIN, Math.min(max, next))) })
    }
    const onEnd = () => {
      handle.removeEventListener('pointermove', onMove)
      handle.removeEventListener('pointerup', onEnd)
      handle.removeEventListener('pointercancel', onEnd)
    }
    handle.addEventListener('pointermove', onMove)
    handle.addEventListener('pointerup', onEnd)
    handle.addEventListener('pointercancel', onEnd)
  }
  return (
    <div
      className="resizer"
      role="separator"
      aria-label="Resize sidebar"
      aria-orientation="vertical"
      aria-valuemin={SIDEBAR_MIN}
      aria-valuemax={maxWidth()}
      aria-valuenow={width}
      tabIndex={0}
      onPointerDown={onPointerDown}
      onDoubleClick={() => updatePrefs({ sidebarWidth: 300 })}
      onKeyDown={(event) => {
        if (event.key === 'ArrowLeft')
          updatePrefs({ sidebarWidth: Math.max(SIDEBAR_MIN, width - 16) })
        if (event.key === 'ArrowRight')
          updatePrefs({ sidebarWidth: Math.min(maxWidth(), width + 16) })
      }}
    />
  )
}

/** The folded list: one icon for each view, and the way back to the full list. */
function Rail({ tab, changes, conflicted }: { tab: Tab; changes: number; conflicted: boolean }) {
  const notes = useNotes((state) => state.notes.length)
  const trayOpen = useNotes((state) => state.trayOpen)
  const open = (next: Tab) => {
    setTab(next)
    updatePrefs({ sidebarCollapsed: false })
  }
  return (
    <nav className="rail" aria-label="Views">
      <button
        type="button"
        className="rail-button"
        data-tip={`Show the list (${modShortcut('⌘\\', 'Ctrl+\\')})`}
        aria-label="Show the list"
        onClick={() => updatePrefs({ sidebarCollapsed: false })}
      >
        <PanelLeftOpen size={16} />
      </button>
      {TABS.map((item, index) => (
        <button
          key={item.id}
          type="button"
          className="rail-button"
          aria-current={tab === item.id || undefined}
          data-tip={`${item.label} (${modShortcut(`⌘${index + 1}`, `Ctrl+${index + 1}`)})`}
          aria-label={item.id === 'changes' ? `Changes, ${changes} files` : item.label}
          onClick={() => open(item.id)}
        >
          <item.icon size={16} />
          {item.id === 'changes' && changes > 0 ? (
            <span className="rail-badge" data-tone={conflicted ? 'warning' : undefined}>
              {changes}
            </span>
          ) : null}
        </button>
      ))}
      <button
        type="button"
        className="rail-button"
        data-open={trayOpen || undefined}
        aria-expanded={trayOpen}
        data-tip={
          notes > 0
            ? `${notes} ${notes === 1 ? 'note' : 'notes'} for the agent (${modShortcut('⌘⇧N', 'Ctrl+Shift+N')})`
            : `Review notes for the agent (${modShortcut('⌘⇧N', 'Ctrl+Shift+N')})`
        }
        aria-label={
          notes > 0
            ? `${notes} ${notes === 1 ? 'note' : 'notes'} for the agent`
            : 'Review notes for the agent'
        }
        onClick={() => setTrayOpen(!trayOpen)}
      >
        <MessageSquareText size={16} />
        {notes > 0 ? (
          <span className="rail-badge" data-tone="accent">
            {notes}
          </span>
        ) : null}
      </button>
    </nav>
  )
}
