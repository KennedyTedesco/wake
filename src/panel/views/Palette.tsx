import {
  Archive,
  ArrowDown,
  ArrowUp,
  Bookmark,
  Bot,
  CheckCheck,
  CloudUpload,
  Columns2,
  Copy,
  ExternalLink,
  File,
  FileDiff,
  FileText,
  GitBranch,
  GitCommitHorizontal,
  GitCompareArrows,
  GitPullRequest,
  History,
  List,
  ListTree,
  type LucideIcon,
  Maximize2,
  MessageSquareText,
  PanelLeft,
  Pencil,
  RefreshCw,
  Rows2,
  Search,
  Sparkles,
  Square,
  SquareTerminal,
  Trash2,
  Undo2,
  WrapText
} from 'lucide-react'
import { type KeyboardEvent, useEffect, useMemo, useRef, useState } from 'react'
import type { RepoSnapshot } from '../../shared/model'
import { openExternal, operation } from '../lib/bridge'
import { copyText } from '../lib/clipboard'
import { hostLabel, modShortcut, pullRequestUrl, splitPath } from '../lib/format'
import { rank } from '../lib/palette'
import { surface } from '../lib/surface'
import { setTrayOpen } from '../state/notes'
import {
  commit,
  draftMessage,
  focusChanges,
  includedFiles,
  promptDiscardFiles,
  publish,
  refresh,
  reviewLastTurn,
  run,
  saveCheckpoint,
  setAllIncluded,
  setReviewBase,
  setTab,
  showFailure,
  sync,
  toast,
  undoCommit,
  updatePrefs,
  useStore
} from '../state/store'

type Command = {
  id: string
  group: string
  title: string
  /** A longer text, such as a path, that matches only when it holds the whole query. */
  path?: string
  hint?: string
  icon: LucideIcon
  keys?: string
  /** Why the command cannot run now. A blocked command stays in the list, dimmed. */
  blocked?: string | null
  run: () => void
}

function focusSummary() {
  setTab('changes')
  requestAnimationFrame(() =>
    document.querySelector<HTMLInputElement>('.composer-summary')?.focus()
  )
}

function useCommands(repo: RepoSnapshot, openBranches: () => void): Command[] {
  const prefs = useStore((state) => state.prefs)
  const syncing = useStore((state) => state.sync) !== null
  const summary = useStore((state) => state.draft.summary.trim())
  const included = useStore((state) => includedFiles(state).length)

  return useMemo(() => {
    const branch = repo.head.kind === 'branch' ? repo.head : null
    const upstream = branch?.upstream && !branch.upstream.gone ? branch.upstream : null
    const remote = repo.remote
    const noFiles = repo.files.length === 0 ? 'No changes' : null
    const busy = syncing ? 'Talking to the remote' : null
    const noRemote = remote ? null : 'This repository has no remote'
    const noUpstream = upstream ? null : 'This branch is not published'
    const prUrl = remote && branch && upstream ? pullRequestUrl(remote, branch.name) : null
    const inTab = surface === 'tab'
    const list: Command[] = [
      {
        id: 'commit',
        group: 'Commit',
        title: `Commit to ${repo.head.kind === 'detached' ? 'detached HEAD' : repo.head.name}`,
        icon: GitCommitHorizontal,
        keys: modShortcut('⌘⏎', 'Ctrl+⏎'),
        blocked: repo.operation
          ? `Finish the ${repo.operation} first`
          : !summary
            ? 'Write a summary first'
            : included === 0
              ? 'Include at least one file'
              : null,
        run: () => void commit()
      },
      {
        id: 'message',
        group: 'Commit',
        title: 'Write the commit message',
        icon: Pencil,
        run: focusSummary
      },
      {
        id: 'message-ai',
        group: 'Commit',
        title: 'Write the commit message with AI',
        icon: Sparkles,
        blocked: included === 0 ? 'Include a file first' : null,
        run: () => {
          setTab('changes')
          void draftMessage()
        }
      },
      {
        id: 'include-all',
        group: 'Commit',
        title: 'Include all files',
        icon: CheckCheck,
        blocked: noFiles,
        run: () => setAllIncluded(true)
      },
      {
        id: 'exclude-all',
        group: 'Commit',
        title: 'Exclude all files',
        icon: Square,
        blocked: noFiles,
        run: () => setAllIncluded(false)
      },
      {
        id: 'stash',
        group: 'Commit',
        title: 'Stash all changes',
        icon: Archive,
        blocked: noFiles,
        run: () =>
          void run('stash.push', {}, { title: 'Could not stash', success: 'Changes stashed' })
      },
      {
        id: 'discard-all',
        group: 'Commit',
        title: 'Discard all changes…',
        icon: Trash2,
        blocked: noFiles,
        run: () => promptDiscardFiles(repo.files)
      },
      ...(repo.lastCommit && !repo.lastCommit.pushed && !repo.operation
        ? [
            {
              id: 'undo-commit',
              group: 'Commit',
              title: 'Undo the last commit',
              hint: repo.lastCommit.summary,
              icon: Undo2,
              run: () => void undoCommit()
            }
          ]
        : []),
      {
        id: 'branches',
        group: 'Branch',
        title: 'Switch or create a branch…',
        icon: GitBranch,
        keys: modShortcut('⌘B', 'Ctrl+B'),
        run: openBranches
      },
      {
        id: 'fetch',
        group: 'Sync',
        title: 'Fetch',
        icon: RefreshCw,
        blocked: noRemote ?? busy,
        run: () => void sync('fetch')
      },
      {
        id: 'pull',
        group: 'Sync',
        title: 'Pull',
        icon: ArrowDown,
        blocked: noUpstream ?? busy,
        run: () => void sync('pull')
      },
      {
        id: 'push',
        group: 'Sync',
        title: 'Push',
        icon: ArrowUp,
        blocked: noUpstream ?? busy,
        run: () => void sync('push')
      },
      ...(branch && !upstream
        ? [
            {
              id: 'publish',
              group: 'Sync',
              title: 'Publish this branch',
              icon: CloudUpload,
              blocked: noRemote ?? busy,
              run: () => void publish()
            }
          ]
        : []),
      {
        id: 'review-branch',
        group: 'Review',
        title: 'Review this branch',
        hint: 'Every change since the branch started',
        icon: GitCompareArrows,
        run: () => {
          setTab('review')
          setReviewBase({ kind: 'branch' })
        }
      },
      {
        id: 'review-turn',
        group: 'Review',
        title: 'Review the last agent turn',
        hint: 'What changed since an agent last started to work',
        icon: Bot,
        run: () => void reviewLastTurn()
      },
      {
        id: 'checkpoint',
        group: 'Review',
        title: 'Save a checkpoint',
        hint: 'A copy of the working tree that you can go back to',
        icon: Bookmark,
        run: () => void saveCheckpoint()
      },
      {
        id: 'notes',
        group: 'Review',
        title: 'Open the review notes',
        icon: MessageSquareText,
        keys: modShortcut('⌘⇧N', 'Ctrl+Shift+N'),
        run: () => setTrayOpen(true)
      },
      {
        id: 'go-changes',
        group: 'Go to',
        title: 'Go to Changes',
        icon: FileDiff,
        keys: modShortcut('⌘1', 'Ctrl+1'),
        run: () => setTab('changes')
      },
      {
        id: 'go-review',
        group: 'Go to',
        title: 'Go to Review',
        icon: GitCompareArrows,
        keys: modShortcut('⌘2', 'Ctrl+2'),
        run: () => setTab('review')
      },
      {
        id: 'go-history',
        group: 'Go to',
        title: 'Go to History',
        icon: History,
        keys: modShortcut('⌘3', 'Ctrl+3'),
        run: () => setTab('history')
      },
      prefs.diffLayout === 'unified'
        ? {
            id: 'layout',
            group: 'View',
            title: 'Show diffs side by side',
            icon: Columns2,
            run: () => updatePrefs({ diffLayout: 'split' })
          }
        : {
            id: 'layout',
            group: 'View',
            title: 'Show diffs unified',
            icon: Rows2,
            run: () => updatePrefs({ diffLayout: 'unified' })
          },
      {
        id: 'wrap',
        group: 'View',
        title: prefs.wrapLines ? 'Stop wrapping long lines' : 'Wrap long lines',
        icon: WrapText,
        run: () => updatePrefs({ wrapLines: !prefs.wrapLines })
      },
      {
        id: 'whitespace',
        group: 'View',
        title: prefs.ignoreWhitespace ? 'Show whitespace changes' : 'Hide whitespace changes',
        icon: FileText,
        run: () => updatePrefs({ ignoreWhitespace: !prefs.ignoreWhitespace })
      },
      {
        id: 'full-file',
        group: 'View',
        title: prefs.fullFile ? 'Show only the changes' : 'Show the whole file',
        icon: FileText,
        run: () => updatePrefs({ fullFile: !prefs.fullFile })
      },
      prefs.changesView === 'tree'
        ? {
            id: 'files-as',
            group: 'View',
            title: 'Show changed files as a list',
            icon: List,
            run: () => updatePrefs({ changesView: 'list' })
          }
        : {
            id: 'files-as',
            group: 'View',
            title: 'Show changed files as a tree',
            icon: ListTree,
            run: () => updatePrefs({ changesView: 'tree' })
          },
      {
        id: 'sidebar',
        group: 'View',
        title: prefs.sidebarCollapsed ? 'Show the list' : 'Hide the list',
        icon: PanelLeft,
        keys: modShortcut('⌘\\', 'Ctrl+\\'),
        run: () => updatePrefs({ sidebarCollapsed: !prefs.sidebarCollapsed })
      },
      {
        id: 'surface',
        group: 'View',
        title: inTab ? 'Back to the terminal' : 'Open Wake in a full-size tab',
        icon: inTab ? SquareTerminal : Maximize2,
        keys: inTab ? 'Esc' : modShortcut('⌘⇧G', 'Ctrl+Shift+G'),
        run: async () => {
          const result = await operation(inTab ? 'view.backToTerminal' : 'view.openTab', {})
          if (!result.ok)
            showFailure(inTab ? 'Could not show the terminal' : 'Could not open the tab', result)
        }
      },
      ...(remote?.webUrl
        ? [
            {
              id: 'web',
              group: 'Repository',
              title: `View on ${hostLabel(remote)}`,
              icon: ExternalLink,
              run: () => void openExternal(remote.webUrl ?? '')
            }
          ]
        : []),
      ...(prUrl
        ? [
            {
              id: 'pr',
              group: 'Repository',
              title: remote?.host === 'gitlab' ? 'Create a merge request' : 'Create a pull request',
              icon: GitPullRequest,
              run: () => void openExternal(prUrl)
            }
          ]
        : []),
      {
        id: 'copy-root',
        group: 'Repository',
        title: 'Copy the repository path',
        icon: Copy,
        run: () => copyText(repo.root) && toast('Path copied')
      },
      {
        id: 'refresh',
        group: 'Repository',
        title: 'Refresh',
        icon: RefreshCw,
        run: () => void refresh()
      }
    ]
    return list
  }, [repo, prefs, syncing, summary, included, openBranches])
}

function fileCommands(repo: RepoSnapshot): Command[] {
  return repo.files.map((file) => {
    const { dir, name } = splitPath(file.path)
    return {
      id: `file:${file.path}`,
      group: 'Changed files',
      title: name,
      path: file.path,
      hint: dir.slice(0, -1),
      icon: File,
      run: () => {
        setTab('changes')
        focusChanges({ kind: 'file', path: file.path })
      }
    }
  })
}

/** Every Wake command by name, and the changed files: type, then Enter. */
export function Palette({
  repo,
  onClose,
  openBranches
}: {
  repo: RepoSnapshot
  onClose: () => void
  openBranches: () => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const [query, setQuery] = useState('')
  const [active, setActive] = useState(0)
  const commands = useCommands(repo, openBranches)
  const files = useMemo(() => fileCommands(repo), [repo])
  const searching = query.trim() !== ''
  const results = useMemo(
    () =>
      searching
        ? rank(
            [...commands, ...files],
            query,
            (command) => command.title,
            (command) => command.path
          )
        : commands,
    [searching, commands, files, query]
  )
  const current = Math.min(active, Math.max(0, results.length - 1))

  useEffect(() => {
    const element = dialog.current
    if (element && !element.open) element.showModal()
  }, [])

  // biome-ignore lint/correctness/useExhaustiveDependencies: the active row is found by its index
  useEffect(() => {
    list.current?.querySelector('[data-active]')?.scrollIntoView({ block: 'nearest' })
  }, [current, results])

  const runCommand = (command: Command | undefined) => {
    if (!command || command.blocked) return
    onClose()
    command.run()
  }

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      if (results.length === 0) return
      const step = event.key === 'ArrowDown' ? 1 : -1
      setActive((current + step + results.length) % results.length)
    } else if (event.key === 'Enter') {
      event.preventDefault()
      runCommand(results[current])
    }
  }

  return (
    <dialog ref={dialog} className="palette" aria-label="Commands" onClose={onClose}>
      <div className="palette-search">
        <Search size={15} aria-hidden />
        <input
          className="palette-input"
          role="combobox"
          aria-expanded
          aria-controls="palette-list"
          aria-activedescendant={results[current] ? `palette-${current}` : undefined}
          aria-label="Run a command or open a changed file"
          placeholder="Run a command or open a changed file…"
          spellCheck={false}
          value={query}
          onChange={(event) => {
            setQuery(event.target.value)
            setActive(0)
          }}
          onKeyDown={onKeyDown}
        />
        <span className="kbd">Esc</span>
      </div>
      <div
        ref={list}
        id="palette-list"
        className="palette-list"
        role="listbox"
        aria-label="Commands"
      >
        {results.length === 0 ? (
          <p className="empty-hint">Nothing matches “{query.trim()}”.</p>
        ) : null}
        {results.map((command, index) => {
          const Icon = command.icon
          const heading =
            !searching && command.group !== results[index - 1]?.group ? command.group : null
          return (
            <div key={command.id} role="presentation">
              {heading ? <div className="palette-group">{heading}</div> : null}
              <div
                id={`palette-${index}`}
                role="option"
                tabIndex={-1}
                aria-selected={index === current}
                aria-disabled={command.blocked ? true : undefined}
                className="palette-item"
                data-active={index === current || undefined}
                onPointerMove={() => setActive(index)}
                onClick={() => runCommand(command)}
                onKeyDown={undefined}
              >
                <Icon size={14} className="palette-icon" aria-hidden />
                <span className="palette-title">{command.title}</span>
                <span className="palette-hint">{command.blocked ?? command.hint}</span>
                {command.keys ? <span className="kbd">{command.keys}</span> : null}
              </div>
            </div>
          )
        })}
      </div>
      <div className="palette-foot" aria-hidden>
        <span>
          <span className="kbd">↑</span>
          <span className="kbd">↓</span> to move
        </span>
        <span>
          <span className="kbd">⏎</span> to run
        </span>
      </div>
    </dialog>
  )
}
