// Every file of a commit (or stash) in one scrolling page, as GitHub shows a pull request, next
// to a filterable tree of the changed files. The tree follows the scroll, and a click on a file
// in the tree scrolls to its diff.
import {
  ChevronDown,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  Columns2,
  Copy,
  FileText,
  Folder,
  FolderOpen,
  ListTree,
  MessageSquarePlus,
  Pilcrow,
  Rows3,
  Search,
  WrapText,
  X
} from 'lucide-react'
import {
  type ReactNode,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState
} from 'react'
import { parsePatch } from '../../shared/diff/parse'
import type { ChangedFile, CommitFile } from '../../shared/model'
import { DiffContent, noteSourceOf } from '../diff/DiffPane'
import { type DiffSource, sourceRevision, useDiff } from '../diff/useDiff'
import { copyText } from '../lib/clipboard'
import { buildTree, filterFiles, type TreeNode, treeOrder } from '../lib/fileTree'
import { plural } from '../lib/format'
import { clearNoteJump, sourceKey, startDraft, useNotes } from '../state/notes'
import { toast, updatePrefs, useStore } from '../state/store'
import { Checkbox } from '../ui/Checkbox'
import { FileStatus } from '../ui/FileStatus'
import { PathLabel } from '../ui/PathLabel'

type File = ChangedFile | CommitFile

/** The files the person marked as viewed: a viewed file folds away, as on GitHub. */
export type ViewedFiles = {
  paths: ReadonlySet<string>
  set: (path: string, viewed: boolean) => void
}

type Props = {
  files: File[]
  sourceFor: (file: ChangedFile) => DiffSource
  /** Scrolls with the diffs above them, such as the commit message. */
  header: ReactNode
  viewed?: ViewedFiles
  /** More buttons in the header of each file. */
  fileActions?: (file: File) => ReactNode
}

// A file this large waits for a click, as on GitHub: drawing it would stall the page.
const LARGE_DIFF_LINES = 3000
const ROW = 20
// Keep in step with `--files-bar` in app.css: sticky file headers sit below the bar.
const BAR_HEIGHT = 38

const statsOf = (file: File) =>
  'additions' in file && file.additions !== null && file.deletions !== null
    ? { additions: file.additions, deletions: file.deletions }
    : null

export function MultiFileDiff({ files, sourceFor, header, viewed, fileActions }: Props) {
  const prefs = useStore((state) => state.prefs)
  const jumpTarget = useNotes((state) => state.jumpTarget)
  const [filter, setFilter] = useState('')
  const [active, setActive] = useState<string | null>(null)
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set())
  const [forcedPaths, setForcedPaths] = useState<ReadonlySet<string>>(new Set())
  const [closedDirs, setClosedDirs] = useState<ReadonlySet<string>>(new Set())
  const [treeOpen, setTreeOpen] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const narrow = useNarrow(root)
  // Narrow: the tree slides over the diffs. Wide: it is a column the person can hide.
  const treeShown = narrow ? treeOpen : !prefs.fileTreeHidden
  const toggleTree = () => {
    if (narrow) setTreeOpen((open) => !open)
    else updatePrefs({ fileTreeHidden: !prefs.fileTreeHidden })
  }
  const scroller = useRef<HTMLDivElement>(null)
  const sections = useRef(new Map<string, HTMLElement>())

  const tree = useMemo(() => buildTree(filterFiles(files, filter)), [files, filter])
  const ordered = useMemo(() => treeOrder(tree), [tree])
  const totals = useMemo(
    () =>
      files.reduce(
        (sum, file) => {
          const stats = statsOf(file)
          return stats
            ? {
                additions: sum.additions + stats.additions,
                deletions: sum.deletions + stats.deletions
              }
            : sum
        },
        { additions: 0, deletions: 0 }
      ),
    [files]
  )

  // The file whose diff crosses the top of the page is the one the tree marks.
  const frame = useRef(0)
  const spy = useCallback(() => {
    cancelAnimationFrame(frame.current)
    frame.current = requestAnimationFrame(() => {
      const element = scroller.current
      if (!element) return
      const line = element.scrollTop + BAR_HEIGHT + 4
      let current: string | null = ordered[0]?.path ?? null
      for (const file of ordered) {
        const section = sections.current.get(file.path)
        if (section && section.offsetTop <= line) current = file.path
      }
      setActive(current)
    })
  }, [ordered])
  useEffect(spy, [spy])
  useEffect(() => () => cancelAnimationFrame(frame.current), [])

  const scrollTo = useCallback((path: string) => {
    setForcedPaths((current) => {
      if (current.has(path)) return current
      const next = new Set(current)
      next.add(path)
      return next
    })
    setActive(path)
    setTreeOpen(false)
    const align = () => {
      const element = scroller.current
      const section = sections.current.get(path)
      if (!element || !section) return
      element.scrollTo({ top: Math.max(0, section.offsetTop - BAR_HEIGHT) })
    }
    align()
    requestAnimationFrame(align)
  }, [])

  // Deep-link jump from NotesTray into a file inside this commit or stash.
  useEffect(() => {
    if (!jumpTarget) return
    const match = files.find((file) => file.path === jumpTarget.path)
    if (!match) return
    if (sourceKey(noteSourceOf(sourceFor(match))) !== sourceKey(jumpTarget.source)) return
    if (filter && !ordered.some((file) => file.path === match.path)) {
      setFilter('')
      return
    }
    setCollapsed((current) => {
      if (!current.has(match.path)) return current
      const next = new Set(current)
      next.delete(match.path)
      return next
    })
    scrollTo(match.path)
    if (jumpTarget.line === undefined) clearNoteJump(jumpTarget.nonce)
  }, [jumpTarget, files, sourceFor, filter, ordered, scrollTo])

  const register = useCallback((path: string, element: HTMLElement | null) => {
    if (element) sections.current.set(path, element)
    else sections.current.delete(path)
  }, [])

  const toggleFile = useCallback((path: string) => {
    setCollapsed((current) => {
      const next = new Set(current)
      if (next.has(path)) next.delete(path)
      else next.add(path)
      return next
    })
  }, [])

  // A file folds when it becomes viewed, and opens again when a change takes the mark away.
  const viewedPaths = viewed?.paths
  const knownViewed = useRef<ReadonlySet<string>>(new Set())
  useEffect(() => {
    if (!viewedPaths) return
    const previous = knownViewed.current
    knownViewed.current = viewedPaths
    setCollapsed((current) => {
      const next = new Set(current)
      for (const path of viewedPaths) if (!previous.has(path)) next.add(path)
      for (const path of previous) if (!viewedPaths.has(path)) next.delete(path)
      return next
    })
  }, [viewedPaths])

  const allCollapsed = ordered.length > 0 && ordered.every((file) => collapsed.has(file.path))
  const viewedCount = viewedPaths ? files.filter((file) => viewedPaths.has(file.path)).length : 0

  return (
    <div
      ref={root}
      className="multi"
      data-narrow={narrow || undefined}
      data-tree-shown={treeShown || undefined}
    >
      <aside className="tree-pane" aria-label="Changed files">
        <label className="search tree-search">
          <Search size={13} aria-hidden />
          <input
            className="search-input"
            aria-label="Filter files"
            placeholder="Filter files"
            value={filter}
            spellCheck={false}
            onChange={(event) => setFilter(event.target.value)}
          />
          {filter ? (
            <button
              type="button"
              className="icon-button"
              aria-label="Clear filter"
              onClick={() => setFilter('')}
            >
              <X size={12} />
            </button>
          ) : null}
        </label>
        <div className="tree" role="tree" aria-label="Changed files">
          {ordered.length === 0 ? <p className="empty-hint">No file matches “{filter}”.</p> : null}
          <TreeRows
            nodes={tree}
            depth={0}
            active={active}
            viewed={viewedPaths}
            closed={closedDirs}
            onToggleDir={(path) =>
              setClosedDirs((current) => {
                const next = new Set(current)
                if (next.has(path)) next.delete(path)
                else next.add(path)
                return next
              })
            }
            onSelect={scrollTo}
          />
        </div>
      </aside>
      <div ref={scroller} className="multi-scroll" onScroll={spy}>
        {header}
        <div className="files-bar">
          <button
            type="button"
            className="icon-button"
            aria-pressed={treeShown}
            title={treeShown ? 'Hide the file tree' : 'Show the file tree'}
            aria-label={treeShown ? 'Hide the file tree' : 'Show the file tree'}
            onClick={toggleTree}
          >
            <ListTree size={14} />
          </button>
          <span className="files-count">
            {filter
              ? `${ordered.length} of ${plural(files.length, 'file')}`
              : plural(files.length, 'file')}
          </span>
          {filter && !treeShown ? (
            <button
              type="button"
              className="filter-pill"
              title="Clear file filter"
              onClick={() => setFilter('')}
            >
              <span>“{filter}”</span>
              <X size={11} />
            </button>
          ) : null}
          {totals.additions > 0 || totals.deletions > 0 ? (
            <span className="diff-stats">
              {totals.additions > 0 ? <span className="stat-add">+{totals.additions}</span> : null}
              {totals.deletions > 0 ? <span className="stat-del">−{totals.deletions}</span> : null}
            </span>
          ) : null}
          {viewedPaths && files.length > 0 ? (
            <span className="files-viewed" data-done={viewedCount === files.length || undefined}>
              {viewedCount} of {files.length} viewed
            </span>
          ) : null}
          <span className="files-bar-spacer" />
          <button
            type="button"
            className="icon-button"
            title={allCollapsed ? 'Expand all files' : 'Collapse all files'}
            aria-label={allCollapsed ? 'Expand all files' : 'Collapse all files'}
            onClick={() =>
              setCollapsed(allCollapsed ? new Set() : new Set(ordered.map((file) => file.path)))
            }
          >
            {allCollapsed ? <ChevronsUpDown size={14} /> : <ChevronsDownUp size={14} />}
          </button>
          <div className="segmented" role="group" aria-label="Diff layout">
            <button
              type="button"
              aria-pressed={prefs.diffLayout === 'unified'}
              title="Unified"
              aria-label="Unified diff"
              onClick={() => updatePrefs({ diffLayout: 'unified' })}
            >
              <Rows3 size={14} />
            </button>
            <button
              type="button"
              aria-pressed={prefs.diffLayout === 'split'}
              title="Side by side"
              aria-label="Side-by-side diff"
              onClick={() => updatePrefs({ diffLayout: 'split' })}
            >
              <Columns2 size={14} />
            </button>
          </div>
          <button
            type="button"
            className="icon-button"
            aria-pressed={prefs.fullFile}
            title={prefs.fullFile ? 'Show only the changes' : 'Show whole files'}
            aria-label={prefs.fullFile ? 'Show only the changes' : 'Show whole files'}
            onClick={() => updatePrefs({ fullFile: !prefs.fullFile })}
          >
            <FileText size={14} />
          </button>
          <button
            type="button"
            className="icon-button"
            aria-pressed={prefs.wrapLines}
            title={prefs.wrapLines ? 'Stop wrapping long lines' : 'Wrap long lines'}
            aria-label={prefs.wrapLines ? 'Stop wrapping long lines' : 'Wrap long lines'}
            onClick={() => updatePrefs({ wrapLines: !prefs.wrapLines })}
          >
            <WrapText size={14} />
          </button>
          <button
            type="button"
            className="icon-button"
            aria-pressed={prefs.ignoreWhitespace}
            title={prefs.ignoreWhitespace ? 'Show whitespace changes' : 'Hide whitespace changes'}
            aria-label={
              prefs.ignoreWhitespace ? 'Show whitespace changes' : 'Hide whitespace changes'
            }
            onClick={() => updatePrefs({ ignoreWhitespace: !prefs.ignoreWhitespace })}
          >
            <Pilcrow size={14} />
          </button>
        </div>
        {ordered.map((file) => (
          <FileSection
            key={file.path}
            file={file}
            source={sourceFor(file)}
            collapsed={collapsed.has(file.path)}
            forceLoad={forcedPaths.has(file.path)}
            onToggle={toggleFile}
            register={register}
            root={scroller}
            viewed={viewed}
            actions={fileActions?.(file)}
          />
        ))}
        {files.length === 0 ? <p className="empty-hint">No file changes.</p> : null}
      </div>
    </div>
  )
}

// Under this width the tree no longer fits beside the diffs.
const NARROW_MAX = 680

function useNarrow(element: React.RefObject<HTMLElement | null>): boolean {
  const [narrow, setNarrow] = useState(false)
  useLayoutEffect(() => {
    const node = element.current
    if (!node) return
    setNarrow(node.clientWidth < NARROW_MAX)
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setNarrow(entry.contentRect.width < NARROW_MAX)
    })
    observer.observe(node)
    return () => observer.disconnect()
  }, [element])
  return narrow
}

function TreeRows({
  nodes,
  depth,
  active,
  viewed,
  closed,
  onToggleDir,
  onSelect
}: {
  nodes: TreeNode<File>[]
  depth: number
  active: string | null
  viewed: ReadonlySet<string> | undefined
  closed: ReadonlySet<string>
  onToggleDir: (path: string) => void
  onSelect: (path: string) => void
}) {
  return nodes.map((node) => {
    const indent = { paddingInlineStart: `${8 + depth * 12}px` }
    if (node.kind === 'dir') {
      const open = !closed.has(node.path)
      return (
        <div key={`d:${node.path}`}>
          <button
            type="button"
            role="treeitem"
            aria-expanded={open}
            className="tree-row tree-dir"
            style={indent}
            title={node.path}
            onClick={() => onToggleDir(node.path)}
          >
            {open ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
            {open ? <FolderOpen size={13} /> : <Folder size={13} />}
            <span className="tree-name">{node.name}</span>
            <span className="folder-count">{treeOrder(node.children).length}</span>
          </button>
          {open ? (
            <div role="group">
              <TreeRows
                nodes={node.children}
                depth={depth + 1}
                active={active}
                viewed={viewed}
                closed={closed}
                onToggleDir={onToggleDir}
                onSelect={onSelect}
              />
            </div>
          ) : null}
        </div>
      )
    }
    const stats = statsOf(node.file)
    return (
      <button
        type="button"
        role="treeitem"
        aria-selected={node.file.path === active}
        key={`f:${node.file.path}`}
        className="tree-row tree-file"
        data-viewed={viewed?.has(node.file.path) || undefined}
        style={{ paddingInlineStart: `${8 + depth * 12 + 18}px` }}
        title={node.file.oldPath ? `${node.file.oldPath} → ${node.file.path}` : node.file.path}
        onClick={() => onSelect(node.file.path)}
      >
        <span className="tree-name" data-kind={node.file.kind}>
          {node.name}
        </span>
        {stats ? (
          <span className="file-stats">
            {stats.additions > 0 ? <span className="stat-add">+{stats.additions}</span> : null}
            {stats.deletions > 0 ? <span className="stat-del">−{stats.deletions}</span> : null}
          </span>
        ) : null}
        <FileStatus kind={node.file.kind} />
      </button>
    )
  })
}

function FileSection({
  file,
  source,
  collapsed,
  forceLoad,
  onToggle,
  register,
  root,
  viewed,
  actions
}: {
  file: File
  source: DiffSource
  collapsed: boolean
  forceLoad: boolean
  onToggle: (path: string) => void
  register: (path: string, element: HTMLElement | null) => void
  root: React.RefObject<HTMLDivElement | null>
  viewed: ViewedFiles | undefined
  actions: ReactNode
}) {
  const ref = useRef<HTMLElement>(null)
  const [near, setNear] = useState(forceLoad)
  const [forced, setForced] = useState(forceLoad)
  const stats = statsOf(file)
  const lines = stats ? stats.additions + stats.deletions : 0
  const large = lines > LARGE_DIFF_LINES

  useEffect(() => {
    if (forceLoad) {
      setNear(true)
      setForced(true)
    }
  }, [forceLoad])

  useEffect(() => {
    register(file.path, ref.current)
    return () => register(file.path, null)
  }, [file.path, register])

  // Diffs load as they come near the screen, so a commit of 300 files opens at once.
  useEffect(() => {
    const element = ref.current
    if (!element || near) return
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setNear(true)
          observer.disconnect()
        }
      },
      { root: root.current, rootMargin: '1500px 0px' }
    )
    observer.observe(element)
    return () => observer.disconnect()
  }, [near, root])

  return (
    <section ref={ref} className="file-section" aria-label={file.path}>
      <header className="file-section-head">
        <button
          type="button"
          className="icon-button"
          aria-expanded={!collapsed}
          aria-label={collapsed ? `Show ${file.path}` : `Hide ${file.path}`}
          onClick={() => onToggle(file.path)}
        >
          {collapsed ? <ChevronRight size={14} /> : <ChevronDown size={14} />}
        </button>
        <PathLabel path={file.path} oldPath={file.oldPath} kind={file.kind} />
        <button
          type="button"
          className="icon-button copy-path"
          aria-label="Copy file path"
          title="Copy file path"
          onClick={() => copyText(file.path) && toast('Path copied')}
        >
          <Copy size={12} />
        </button>
        {stats && (stats.additions > 0 || stats.deletions > 0) ? (
          <span className="diff-stats">
            {stats.additions > 0 ? <span className="stat-add">+{stats.additions}</span> : null}
            {stats.deletions > 0 ? <span className="stat-del">−{stats.deletions}</span> : null}
          </span>
        ) : null}
        <button
          type="button"
          className="icon-button"
          aria-label={`Add a note on ${file.path}`}
          title="Add a note on this file for the agent (or click + on a line)"
          onClick={() => {
            if (collapsed) onToggle(file.path)
            startDraft({ source: noteSourceOf(source), path: file.path, anchor: { kind: 'file' } })
          }}
        >
          <MessageSquarePlus size={13} />
        </button>
        {actions}
        <FileStatus kind={file.kind} />
        {viewed ? (
          <span className="viewed-toggle" data-on={viewed.paths.has(file.path) || undefined}>
            <Checkbox
              state={viewed.paths.has(file.path) ? 'on' : 'off'}
              label={viewed.paths.has(file.path) ? 'Mark as not viewed' : 'Mark as viewed'}
              onChange={(next) => viewed.set(file.path, next)}
            />
            <span aria-hidden>Viewed</span>
          </span>
        ) : null}
      </header>
      {collapsed ? null : near && (!large || forced) ? (
        <SectionBody source={source} />
      ) : near && large ? (
        <div className="file-section-gate">
          <span className="muted">Large diff: {lines.toLocaleString('en')} changed lines.</span>
          <button type="button" className="button" onClick={() => setForced(true)}>
            Load diff
          </button>
        </div>
      ) : (
        <div style={{ minBlockSize: Math.min(4000, (lines + 8) * ROW) }} />
      )}
    </section>
  )
}

function SectionBody({ source }: { source: DiffSource }) {
  const ignoreWhitespace = useStore((state) => state.prefs.ignoreWhitespace)
  const load = useDiff(source, sourceRevision(source, 0), ignoreWhitespace)
  const diff = load.status === 'ready' ? load.diff : null
  const patch = useMemo(() => (diff?.kind === 'text' ? parsePatch(diff.patch) : null), [diff])
  if (load.status === 'loading') {
    return (
      <div className="file-section-gate">
        <span className="spinner" />
      </div>
    )
  }
  if (load.status === 'error') {
    return (
      <div className="file-section-gate">
        <span className="muted">{load.message}</span>
      </div>
    )
  }
  return (
    <div className="file-section-body">
      <DiffContent
        source={source}
        diff={load.diff}
        patch={patch}
        selectable={false}
        navigator={null}
        inline
      />
    </div>
  )
}
