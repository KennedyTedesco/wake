import {
  AlertCircle,
  ArrowDown,
  ArrowUp,
  ChevronDown,
  CircleCheck,
  CircleDot,
  CircleX,
  CloudUpload,
  Copy,
  ExternalLink,
  FolderGit2,
  GitBranch,
  GitPullRequest,
  Maximize2,
  RefreshCw,
  Search,
  SquareTerminal
} from 'lucide-react'
import { useRef } from 'react'
import type { PullRequest, RepoSnapshot } from '../../shared/model'
import { openExternal, operation } from '../lib/bridge'
import { copyText } from '../lib/clipboard'
import { hostLabel, modShortcut, plural, pullRequestUrl, timeAgo } from '../lib/format'
import { surface } from '../lib/surface'
import { openDialog, publish, refresh, showFailure, sync, toast, useStore } from '../state/store'
import { type MenuItem, openMenuBelow } from '../ui/Menu'
import { BranchMenu } from './BranchMenu'
import { usePullRequest } from './ChangesDetail'

export function Toolbar({
  repo,
  branchesOpen,
  setBranchesOpen,
  onOpenPalette
}: {
  repo: RepoSnapshot
  branchesOpen: boolean
  setBranchesOpen: (open: boolean | ((prev: boolean) => boolean)) => void
  onOpenPalette: () => void
}) {
  const branchButton = useRef<HTMLButtonElement>(null)
  const pr = usePullRequest(repo)
  return (
    <header className="toolbar">
      <div className="crumbs">
        <RepoButton repo={repo} />
        <span className="crumb-sep" aria-hidden>
          /
        </span>
        <button
          ref={branchButton}
          type="button"
          className="crumb crumb-branch"
          data-open={branchesOpen || undefined}
          aria-expanded={branchesOpen}
          aria-haspopup="dialog"
          aria-label={`Current branch: ${headLabel(repo)}`}
          data-tip={`Switch branch (${modShortcut('⌘B', 'Ctrl+B')})`}
          onClick={() => setBranchesOpen((open) => !open)}
        >
          <GitBranch size={14} className="crumb-icon" />
          <span className="crumb-name">{headLabel(repo)}</span>
          <ChevronDown size={12} className="crumb-chevron" />
        </button>
        {pr ? <PullRequestPill pr={pr} /> : null}
      </div>
      <button
        type="button"
        className="palette-trigger"
        aria-label="Run a command"
        aria-haspopup="dialog"
        data-tip={`Run a command (${modShortcut('⌘K', 'Ctrl+K')})`}
        onClick={onOpenPalette}
      >
        <Search size={13} />
        <span className="palette-trigger-label">Commands</span>
        <span className="kbd">{modShortcut('⌘K', 'Ctrl+K')}</span>
      </button>
      <SyncButton repo={repo} />
      <ViewSwitch />
      {branchesOpen ? (
        <BranchMenu
          repo={repo}
          anchorRef={branchButton}
          anchorX={branchButton.current?.offsetLeft ?? 0}
          onClose={() => setBranchesOpen(false)}
        />
      ) : null}
    </header>
  )
}

function PullRequestPill({ pr }: { pr: PullRequest }) {
  const icon =
    pr.checks === 'passing' ? (
      <CircleCheck size={12} />
    ) : pr.checks === 'failing' ? (
      <CircleX size={12} />
    ) : pr.checks === 'pending' ? (
      <CircleDot size={12} />
    ) : (
      <GitPullRequest size={12} />
    )
  const tone = pr.checks ?? (pr.draft ? 'draft' : 'open')
  return (
    <button
      type="button"
      className="pr-pill"
      data-tone={tone}
      data-tip={`${pr.draft ? 'Draft PR' : 'Open PR'} #${pr.number}: ${pr.title}`}
      aria-label={`Open pull request #${pr.number}: ${pr.title}`}
      onClick={() => void openExternal(pr.url)}
    >
      {icon}
      <span>#{pr.number}</span>
    </button>
  )
}

/** In the sidebar: open the full-size tab. In the tab: go back to the terminal (also Escape). */
function ViewSwitch() {
  const inTab = surface === 'tab'
  const label = inTab
    ? 'Back to the terminal (Esc)'
    : `Open Wake in a full-size tab (${modShortcut('⌘⇧G', 'Ctrl+Shift+G')})`
  return (
    <button
      type="button"
      className="icon-button toolbar-switch"
      data-tip={label}
      aria-label={label}
      onClick={async () => {
        const result = await operation(inTab ? 'view.backToTerminal' : 'view.openTab', {})
        if (!result.ok)
          showFailure(inTab ? 'Could not show the terminal' : 'Could not open the tab', result)
      }}
    >
      {inTab ? <SquareTerminal size={15} /> : <Maximize2 size={14} />}
    </button>
  )
}

function headLabel(repo: RepoSnapshot): string {
  switch (repo.head.kind) {
    case 'branch':
    case 'unborn':
      return repo.head.name
    case 'detached':
      return `Detached at ${repo.head.sha.slice(0, 7)}`
  }
}

function RepoButton({ repo }: { repo: RepoSnapshot }) {
  const remote = repo.remote
  const branch = repo.head.kind === 'branch' ? repo.head.name : null
  const prUrl =
    remote &&
    branch &&
    repo.head.kind === 'branch' &&
    repo.head.upstream &&
    !repo.head.upstream.gone
      ? pullRequestUrl(remote, branch)
      : null

  const items: MenuItem[] = [
    ...(remote?.webUrl
      ? [
          {
            label: `View on ${hostLabel(remote)}`,
            icon: ExternalLink,
            onSelect: () => void openExternal(remote.webUrl ?? '')
          }
        ]
      : []),
    ...(prUrl
      ? [
          {
            label: remote?.host === 'gitlab' ? 'Create merge request' : 'Create pull request',
            icon: GitPullRequest,
            onSelect: () => void openExternal(prUrl)
          }
        ]
      : []),
    {
      label: 'Copy repository path',
      icon: Copy,
      onSelect: () => copyText(repo.root) && toast('Path copied')
    },
    { separator: true },
    { label: 'Refresh', icon: RefreshCw, onSelect: () => void refresh() }
  ]

  return (
    <button
      type="button"
      className="crumb crumb-repo"
      aria-label={`Repository: ${repo.repoName}`}
      data-tip={repo.root}
      aria-haspopup="menu"
      onClick={(event) => openMenuBelow(event.currentTarget, items)}
    >
      <FolderGit2 size={14} className="crumb-icon" />
      <span className="crumb-name">{repo.repoName}</span>
      <ChevronDown size={12} className="crumb-chevron" />
    </button>
  )
}

type SyncAction = {
  /** The verb on the button. */
  label: string
  /** What the button does, in full, for the tooltip. */
  hint: string
  /** The state of the link with the remote, shown beside the button when there is room. */
  detail: string
  icon: typeof RefreshCw
  ahead: number
  behind: number
  run: () => void
  disabled?: boolean
  tone?: 'warning'
}

function primaryAction(repo: RepoSnapshot): SyncAction {
  const remoteName = repo.remote?.name ?? 'origin'
  const fetched = repo.lastFetchedAt
    ? `Last fetched ${timeAgo(repo.lastFetchedAt)}`
    : 'Never fetched'
  if (!repo.remote) {
    return {
      label: 'No remote',
      hint: 'Add a remote to sync',
      detail: 'This repository has no remote',
      icon: CloudUpload,
      ahead: 0,
      behind: 0,
      run: () => {},
      disabled: true
    }
  }
  if (repo.head.kind === 'branch' && !repo.head.upstream) {
    return {
      label: 'Publish',
      hint: `Publish this branch to ${remoteName}`,
      detail: 'Only on this computer',
      icon: CloudUpload,
      ahead: 0,
      behind: 0,
      run: () => void publish()
    }
  }
  const upstream = repo.head.kind === 'branch' ? repo.head.upstream : null
  if (upstream?.gone) {
    return {
      label: 'Republish',
      hint: `Publish this branch to ${remoteName} again`,
      detail: 'The upstream branch was deleted',
      icon: AlertCircle,
      ahead: 0,
      behind: 0,
      run: () => void publish(),
      tone: 'warning'
    }
  }
  const ahead = upstream?.ahead ?? 0
  const behind = upstream?.behind ?? 0
  if (behind > 0) {
    return {
      label: 'Pull',
      hint: `Pull ${plural(behind, 'commit')} from ${remoteName}`,
      detail: fetched,
      icon: ArrowDown,
      ahead,
      behind,
      run: () => void sync('pull')
    }
  }
  if (ahead > 0) {
    return {
      label: 'Push',
      hint: `Push ${plural(ahead, 'commit')} to ${remoteName}`,
      detail: fetched,
      icon: ArrowUp,
      ahead,
      behind,
      run: () => void sync('push')
    }
  }
  return {
    label: 'Fetch',
    hint: `Fetch from ${remoteName}`,
    detail: fetched,
    icon: RefreshCw,
    ahead,
    behind,
    run: () => void sync('fetch')
  }
}

const RUNNING_LABEL = {
  fetch: 'Fetching',
  pull: 'Pulling',
  push: 'Pushing',
  publish: 'Publishing'
} as const

function SyncButton({ repo }: { repo: RepoSnapshot }) {
  const running = useStore((state) => state.sync)
  const action = primaryAction(repo)
  const Icon = action.icon
  const hasUpstream =
    repo.head.kind === 'branch' && repo.head.upstream !== null && !repo.head.upstream.gone

  const more = (element: HTMLElement) =>
    openMenuBelow(element, [
      {
        label: 'Fetch',
        icon: RefreshCw,
        disabled: !repo.remote,
        onSelect: () => void sync('fetch')
      },
      { label: 'Pull', icon: ArrowDown, disabled: !hasUpstream, onSelect: () => void sync('pull') },
      { label: 'Push', icon: ArrowUp, disabled: !hasUpstream, onSelect: () => void sync('push') },
      { separator: true },
      {
        label: 'Force push…',
        destructive: true,
        disabled: !hasUpstream,
        onSelect: () =>
          openDialog({
            kind: 'confirm',
            title: 'Force push?',
            body: 'This replaces the branch on the remote with your local branch. Commits that only exist on the remote are lost. Wake uses --force-with-lease, so it stops if someone pushed since your last fetch.',
            confirmLabel: 'Force push',
            destructive: true,
            onConfirm: () => sync('push', true)
          })
      }
    ])

  return (
    <div className="sync" data-tone={action.tone}>
      <span className="sync-detail">
        {running ? running.text || 'Talking to the remote' : action.detail}
      </span>
      <div className="sync-buttons">
        <button
          type="button"
          className="sync-main"
          disabled={action.disabled || running !== null}
          onClick={action.run}
          data-tip={`${action.hint} · ${action.detail}`}
        >
          {running ? <span className="spinner" /> : <Icon size={14} className="sync-icon" />}
          <span className="sync-label">
            {running ? `${RUNNING_LABEL[running.op]}…` : action.label}
          </span>
          {!running && action.behind > 0 ? (
            <span className="count" data-tone="accent">
              {action.behind}
              <ArrowDown size={10} strokeWidth={2.5} />
            </span>
          ) : null}
          {!running && action.ahead > 0 ? (
            <span className="count" data-tone="accent">
              {action.ahead}
              <ArrowUp size={10} strokeWidth={2.5} />
            </span>
          ) : null}
        </button>
        <button
          type="button"
          className="sync-more"
          aria-label="More sync actions"
          data-tip="More sync actions"
          aria-haspopup="menu"
          disabled={running !== null}
          onClick={(event) => more(event.currentTarget)}
        >
          <ChevronDown size={12} />
        </button>
      </div>
      {running?.percent !== null && running?.percent !== undefined ? (
        <span className="toolbar-progress" style={{ inlineSize: `${running.percent}%` }} />
      ) : null}
    </div>
  )
}
