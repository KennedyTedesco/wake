import { useVirtualizer } from '@tanstack/react-virtual'
import {
  Archive,
  ChevronDown,
  ChevronRight,
  Copy,
  EyeOff,
  FolderOpen,
  GitMerge,
  List,
  ListTree,
  MoreHorizontal,
  Search,
  Trash2,
  Undo2,
  X
} from 'lucide-react'
import { type KeyboardEvent, useEffect, useMemo, useRef, useState } from 'react'
import type { ChangedFile, RepoSnapshot } from '../../shared/model'
import { copyText } from '../lib/clipboard'
import { buildTree, filterFiles, type TreeRow, visibleRows } from '../lib/fileTree'
import { plural, splitPath } from '../lib/format'
import type { ChangesView } from '../lib/prefs'
import {
  type ChangesFocus,
  focusChanges,
  type Inclusion,
  openDialog,
  promptDiscardFiles,
  run,
  setAllIncluded,
  setInclusion,
  setInclusions,
  toast,
  updatePrefs,
  useStore
} from '../state/store'
import { Checkbox, type CheckState } from '../ui/Checkbox'
import { FileStatus } from '../ui/FileStatus'
import { contextMenu, type MenuItem, openMenuBelow } from '../ui/Menu'
import { PathLabel } from '../ui/PathLabel'
import { NoChanges } from './ChangesDetail'
import { CommitBox } from './CommitBox'

function checkState(inclusion: Inclusion | undefined): CheckState {
  if (!inclusion || inclusion.kind === 'all') return 'on'
  if (inclusion.kind === 'none') return 'off'
  return inclusion.lines.length === 0 ? 'off' : 'mixed'
}

function fileMenu(file: ChangedFile, repo: RepoSnapshot): MenuItem[] {
  const { name } = splitPath(file.path)
  const dot = name.lastIndexOf('.')
  const extension = dot > 0 ? name.slice(dot) : null
  const ignore = (pattern: string) =>
    void run(
      'changes.ignore',
      { pattern },
      { title: 'Could not update .gitignore', success: `Added ${pattern} to .gitignore` }
    )
  return [
    {
      label: 'Discard changes…',
      icon: Undo2,
      destructive: true,
      onSelect: () => promptDiscardFiles([file])
    },
    ...(file.kind === 'untracked'
      ? [
          { separator: true } as const,
          { label: 'Ignore file', icon: EyeOff, onSelect: () => ignore(file.path) },
          ...(extension
            ? [
                {
                  label: `Ignore all ${extension} files`,
                  icon: EyeOff,
                  onSelect: () => ignore(`*${extension}`)
                }
              ]
            : [])
        ]
      : []),
    { separator: true },
    {
      label: 'Copy file path',
      icon: Copy,
      onSelect: () => copyText(file.path) && toast('Path copied')
    },
    {
      label: 'Copy full path',
      icon: Copy,
      onSelect: () => copyText(`${repo.root}/${file.path}`) && toast('Path copied')
    },
    ...(file.kind !== 'deleted'
      ? [
          {
            label: 'Open in editor',
            icon: FolderOpen,
            onSelect: () =>
              void run(
                'workspace.openFile',
                { path: file.path },
                { title: 'Could not open the file' }
              )
          }
        ]
      : [])
  ]
}

export function ChangesList({ repo, narrow }: { repo: RepoSnapshot; narrow: boolean }) {
  const inclusions = useStore((state) => state.inclusions)
  const focus = useStore((state) => state.changesFocus)
  const [filter, setFilter] = useState('')
  const files = repo.files
  const filtered = useMemo(() => filterFiles(files, filter), [files, filter])
  const view = useStore((state) => state.prefs.changesView)
  const included = files.filter((file) => checkState(inclusions[file.path]) !== 'off').length
  const allState: CheckState =
    included === 0
      ? 'off'
      : included === files.length && files.every((f) => checkState(inclusions[f.path]) === 'on')
        ? 'on'
        : 'mixed'

  const promptStash = () =>
    openDialog({
      kind: 'prompt',
      title: 'Stash all changes',
      label: 'Message (optional)',
      initial: '',
      placeholder: 'WIP: describe your changes',
      confirmLabel: 'Stash',
      allowEmpty: true,
      onSubmit: (message) =>
        run(
          'stash.push',
          { ...(message.trim() ? { message: message.trim() } : {}) },
          { title: 'Could not stash', success: 'Changes stashed' }
        )
    })

  const excludedFiles = files.filter((file) => checkState(inclusions[file.path]) === 'off')

  const headerMenu = (element: HTMLElement) =>
    openMenuBelow(element, [
      {
        label: 'Stash all changes',
        icon: Archive,
        disabled: files.length === 0,
        onSelect: () =>
          void run('stash.push', {}, { title: 'Could not stash', success: 'Changes stashed' })
      },
      {
        label: 'Stash with message…',
        icon: Archive,
        disabled: files.length === 0,
        onSelect: promptStash
      },
      { separator: true },
      ...(excludedFiles.length > 0 && excludedFiles.length < files.length
        ? [
            {
              label: `Discard excluded changes (${excludedFiles.length})…`,
              icon: Undo2,
              destructive: true,
              onSelect: () => promptDiscardFiles(excludedFiles)
            } as const
          ]
        : []),
      {
        label: 'Discard all changes…',
        icon: Trash2,
        destructive: true,
        disabled: files.length === 0,
        onSelect: () => promptDiscardFiles(files)
      }
    ])

  const headerLabel =
    files.length === 0
      ? 'No changed files'
      : filter.trim()
        ? `${filtered.length} of ${plural(files.length, 'file')}`
        : included < files.length
          ? `${included} of ${files.length} included`
          : plural(files.length, 'changed file')

  return (
    <div className="changes">
      {repo.operation ? <OperationBanner repo={repo} /> : null}
      <div className="list-header">
        <Checkbox
          state={files.length === 0 ? 'off' : allState}
          label={allState === 'on' ? 'Exclude all files' : 'Include all files'}
          disabled={files.length === 0}
          onChange={setAllIncluded}
        />
        <span className="list-title">{headerLabel}</span>
        {files.length > 0 ? (
          <div className="segmented" role="group" aria-label="Show files as">
            <button
              type="button"
              aria-pressed={view === 'tree'}
              data-tip="Show as a tree"
              aria-label="Show as a tree"
              onClick={() => updatePrefs({ changesView: 'tree' })}
            >
              <ListTree size={14} />
            </button>
            <button
              type="button"
              aria-pressed={view === 'list'}
              data-tip="Show as a list"
              aria-label="Show as a list"
              onClick={() => updatePrefs({ changesView: 'list' })}
            >
              <List size={14} />
            </button>
          </div>
        ) : null}
        <button
          type="button"
          className="icon-button"
          aria-label="Changes actions"
          aria-haspopup="menu"
          onClick={(event) => headerMenu(event.currentTarget)}
        >
          <MoreHorizontal size={14} />
        </button>
      </div>
      {files.length > 0 ? (
        <label className="search list-search">
          <Search size={13} aria-hidden />
          <input
            className="search-input"
            aria-label="Filter changed files"
            placeholder="Filter files (/)"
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
      ) : null}
      {files.length === 0 && narrow ? (
        <div className="narrow-empty">
          <NoChanges repo={repo} compact />
        </div>
      ) : (
        <FileRows
          repo={repo}
          files={filtered}
          filter={filter}
          focus={focus}
          inclusions={inclusions}
          view={view}
          narrow={narrow}
        />
      )}
      {repo.filesTruncated ? (
        <p className="list-note">
          Only the first files are listed. Add a .gitignore to hide build output.
        </p>
      ) : null}
      {repo.stashCount > 0 ? (
        <button
          type="button"
          className="stash-entry"
          data-active={focus?.kind === 'stash' || undefined}
          onClick={() => focusChanges({ kind: 'stash', index: 0 })}
        >
          <Archive size={14} />
          <span>Stashed changes</span>
          <span className="count">{repo.stashCount}</span>
        </button>
      ) : null}
      <CommitBox repo={repo} includedCount={included} />
    </div>
  )
}

type Row = TreeRow<ChangedFile>

/** What a group of files adds up to: all in, none in, or some. */
function groupState(files: ChangedFile[], inclusions: Record<string, Inclusion>): CheckState {
  let on = 0
  let off = 0
  for (const file of files) {
    const state = checkState(inclusions[file.path])
    if (state === 'on') on++
    else if (state === 'off') off++
  }
  return on === files.length ? 'on' : off === files.length ? 'off' : 'mixed'
}

function setGroupIncluded(files: ChangedFile[], include: boolean) {
  const value: Inclusion = include ? { kind: 'all' } : { kind: 'none' }
  setInclusions(Object.fromEntries(files.map((file) => [file.path, value])))
}

function folderMenu(
  row: Extract<Row, { kind: 'dir' }>,
  onCollapseAll: () => void,
  onExpandAll: () => void
): MenuItem[] {
  return [
    { label: 'Include folder', onSelect: () => setGroupIncluded(row.files, true) },
    { label: 'Exclude folder', onSelect: () => setGroupIncluded(row.files, false) },
    { separator: true },
    {
      label: `Discard changes in ${row.name}…`,
      icon: Undo2,
      destructive: true,
      onSelect: () => promptDiscardFiles(row.files)
    },
    { separator: true },
    {
      label: 'Copy folder path',
      icon: Copy,
      onSelect: () => copyText(row.path) && toast('Path copied')
    },
    { label: 'Expand all folders', onSelect: onExpandAll },
    { label: 'Collapse all folders', onSelect: onCollapseAll }
  ]
}

const EMPTY_SET: ReadonlySet<string> = new Set()

function FileRows({
  repo,
  files,
  filter,
  focus,
  inclusions,
  view,
  narrow
}: {
  repo: RepoSnapshot
  files: ChangedFile[]
  filter: string
  focus: ChangesFocus
  inclusions: Record<string, Inclusion>
  view: ChangesView
  narrow: boolean
}) {
  const [closed, setClosed] = useState<ReadonlySet<string>>(new Set())
  const tree = useMemo(() => buildTree(files), [files])
  const effectiveClosed = filter.trim() ? EMPTY_SET : closed
  const rows = useMemo<Row[]>(
    () =>
      view === 'tree'
        ? visibleRows(tree, effectiveClosed)
        : files.map((file) => ({ kind: 'file', name: file.path, file, depth: 0 })),
    [view, tree, effectiveClosed, files]
  )
  const scrollRef = useRef<HTMLDivElement>(null)
  const rowSize = view === 'tree' ? 26 : 28
  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => rowSize,
    overscan: 12
  })
  // Re-measure when switching between tree (26px) and list (28px).
  // biome-ignore lint/correctness/useExhaustiveDependencies: rowSize governs item height
  useEffect(() => {
    virtualizer.measure()
  }, [rowSize, virtualizer])

  const focusedIndex =
    focus?.kind === 'file'
      ? rows.findIndex((row) => row.kind === 'file' && row.file.path === focus.path)
      : -1

  const toggleFolder = (path: string) =>
    setClosed((current) => {
      const next = new Set(current)
      if (next.has(path)) next.delete(path)
      else next.add(path)
      return next
    })
  const collapseAll = () =>
    setClosed(
      new Set(visibleRows(tree, new Set()).flatMap((row) => (row.kind === 'dir' ? [row.path] : [])))
    )
  const expandAll = () => setClosed(new Set())

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      const step = event.key === 'ArrowDown' ? 1 : -1
      // Folders are skipped: the arrows walk the files, as the diff beside them does.
      for (let index = focusedIndex + step; index >= 0 && index < rows.length; index += step) {
        const row = rows[index]
        if (row?.kind !== 'file') continue
        focusChanges({ kind: 'file', path: row.file.path }, !narrow)
        virtualizer.scrollToIndex(index, { align: 'auto' })
        break
      }
    } else if (event.key === 'Enter' && focusedIndex >= 0) {
      const row = rows[focusedIndex]
      if (row?.kind === 'file') {
        event.preventDefault()
        focusChanges({ kind: 'file', path: row.file.path }, true)
      }
    } else if (event.key === ' ' && focusedIndex >= 0) {
      event.preventDefault()
      const row = rows[focusedIndex]
      if (row?.kind === 'file') {
        const on = checkState(inclusions[row.file.path]) === 'on'
        setInclusion(row.file.path, on ? { kind: 'none' } : { kind: 'all' })
      }
    } else if (
      (event.key === 'Delete' || event.key === 'Backspace') &&
      !event.metaKey &&
      !event.ctrlKey &&
      !event.altKey &&
      event.target === event.currentTarget &&
      focusedIndex >= 0
    ) {
      const row = rows[focusedIndex]
      if (row?.kind === 'file') {
        event.preventDefault()
        promptDiscardFiles([row.file])
      }
    }
  }

  const isTree = view === 'tree'
  const items = virtualizer.getVirtualItems()
  const mountedActive = items.some((item) => item.index === focusedIndex)
  const activeDescendant = mountedActive && focusedIndex >= 0 ? `file-${focusedIndex}` : undefined

  const content = (
    <>
      {rows.length === 0 && filter.trim() ? (
        <p className="empty-hint">No changed file matches “{filter}”.</p>
      ) : null}
      <div style={{ blockSize: virtualizer.getTotalSize(), position: 'relative' }}>
        {items.map((item) => {
          const row = rows[item.index]
          if (!row) return null
          const lead = { '--depth': row.depth } as React.CSSProperties
          if (row.kind === 'dir') {
            const state = groupState(row.files, inclusions)
            return (
              <div
                key={`d:${row.path}`}
                role="treeitem"
                tabIndex={-1}
                aria-expanded={row.open}
                className="file-row folder-row"
                style={{ transform: `translateY(${item.start}px)` }}
                onClick={() => toggleFolder(row.path)}
                onKeyDown={undefined}
                onContextMenu={contextMenu(() => folderMenu(row, collapseAll, expandAll))}
                title={row.path}
              >
                <Checkbox
                  state={state}
                  label={state === 'on' ? `Exclude ${row.path}` : `Include ${row.path}`}
                  onChange={(include) => setGroupIncluded(row.files, include)}
                />
                <span className="tree-lead" style={lead}>
                  {row.open ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                </span>
                <span className="folder-name">{row.name}</span>
                <button
                  type="button"
                  className="icon-button row-discard"
                  data-tip={`Discard changes in ${row.name}…`}
                  aria-label={`Discard changes in ${row.path}`}
                  onClick={(event) => {
                    event.stopPropagation()
                    promptDiscardFiles(row.files)
                  }}
                >
                  <Undo2 size={12} />
                </button>
                <span className="folder-count">{row.files.length}</span>
              </div>
            )
          }
          const { file } = row
          const { dir, name } = splitPath(file.path)
          const inc = inclusions[file.path]
          const state = checkState(inc)
          const oldLabel = file.oldPath
            ? splitPath(file.oldPath).dir === dir
              ? splitPath(file.oldPath).name
              : file.oldPath
            : null
          const rowProps = {
            id: `file-${item.index}`,
            'aria-selected': item.index === focusedIndex,
            'data-excluded': state === 'off' || undefined,
            className: 'file-row',
            style: { transform: `translateY(${item.start}px)` },
            onClick: () => focusChanges({ kind: 'file', path: file.path }),
            onKeyDown: undefined,
            onContextMenu: contextMenu(() => fileMenu(file, repo)),
            title: file.oldPath ? `${file.oldPath} → ${file.path}` : file.path
          }
          const rowInner = (
            <>
              <Checkbox
                state={state}
                label={
                  state === 'on'
                    ? `Exclude ${name} from the commit`
                    : `Include ${name} in the commit`
                }
                onChange={(include) =>
                  setInclusion(file.path, include ? { kind: 'all' } : { kind: 'none' })
                }
              />
              {isTree ? (
                <>
                  <span className="tree-lead" style={lead} />
                  <span className="path-label">
                    <span className="path-name" data-kind={file.kind}>
                      {name}
                    </span>
                    {oldLabel ? <span className="path-dir">← {oldLabel}</span> : null}
                  </span>
                </>
              ) : (
                <PathLabel path={file.path} oldPath={file.oldPath} kind={file.kind} />
              )}
              {inc?.kind === 'lines' && inc.lines.length > 0 && inc.lines.length < inc.total ? (
                <span
                  className="partial-count"
                  data-tip={`${inc.lines.length} of ${inc.total} changed lines included`}
                >
                  {inc.lines.length}/{inc.total}
                </span>
              ) : null}
              <button
                type="button"
                className="icon-button row-discard"
                data-tip={`Discard changes in ${name}…`}
                aria-label={`Discard changes in ${file.path}`}
                onClick={(event) => {
                  event.stopPropagation()
                  promptDiscardFiles([file])
                }}
              >
                <Undo2 size={12} />
              </button>
              <FileStatus kind={file.kind} />
            </>
          )
          return isTree ? (
            <div key={file.path} role="treeitem" tabIndex={-1} {...rowProps}>
              {rowInner}
            </div>
          ) : (
            <div key={file.path} role="option" tabIndex={-1} {...rowProps}>
              {rowInner}
            </div>
          )
        })}
      </div>
    </>
  )

  return isTree ? (
    <div
      ref={scrollRef}
      className="file-list"
      data-view={view}
      role="tree"
      tabIndex={0}
      aria-label="Changed files"
      aria-activedescendant={activeDescendant}
      onKeyDown={onKeyDown}
    >
      {content}
    </div>
  ) : (
    <div
      ref={scrollRef}
      className="file-list"
      data-view={view}
      role="listbox"
      tabIndex={0}
      aria-label="Changed files"
      aria-activedescendant={activeDescendant}
      onKeyDown={onKeyDown}
    >
      {content}
    </div>
  )
}

const OPERATION_LABEL = {
  merge: 'Merge',
  rebase: 'Rebase',
  'cherry-pick': 'Cherry-pick',
  revert: 'Revert'
} as const

function OperationBanner({ repo }: { repo: RepoSnapshot }) {
  if (!repo.operation) return null
  const label = OPERATION_LABEL[repo.operation]
  const conflicts = repo.files.filter((file) => file.kind === 'conflicted').length
  return (
    <div className="banner" data-tone={conflicts > 0 ? 'warning' : 'info'}>
      <GitMerge size={15} />
      <div className="banner-text">
        <strong>{label} in progress</strong>
        <span>
          {conflicts > 0
            ? `${plural(conflicts, 'conflicted file')} to resolve`
            : 'All conflicts are resolved'}
        </span>
      </div>
      <div className="banner-actions">
        <button
          type="button"
          className="button"
          onClick={() =>
            openDialog({
              kind: 'confirm',
              title: `Abort the ${label.toLowerCase()}?`,
              body: 'The repository goes back to how it was before it started. Conflict resolutions you made are lost.',
              confirmLabel: `Abort ${label.toLowerCase()}`,
              destructive: true,
              onConfirm: async () => {
                await run(
                  'operation.abort',
                  {},
                  {
                    title: `Could not abort the ${label.toLowerCase()}`,
                    success: `${label} aborted`
                  }
                )
              }
            })
          }
        >
          Abort
        </button>
        <button
          type="button"
          className="button"
          data-variant="primary"
          disabled={conflicts > 0}
          onClick={() =>
            void run(
              'operation.continue',
              {},
              {
                title: `Could not continue the ${label.toLowerCase()}`,
                success: `${label} completed`
              }
            )
          }
        >
          {repo.operation === 'merge' ? 'Commit merge' : 'Continue'}
        </button>
      </div>
    </div>
  )
}
