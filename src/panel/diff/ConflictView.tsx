import { Check, ChevronDown, ChevronUp, ExternalLink, GitMerge } from 'lucide-react'
import { useMemo, useRef, useState } from 'react'
import type { FileDiff } from '../../shared/model'
import { openDialog, run } from '../state/store'
import { splitLines } from './rows'

type Props = { path: string; diff: Extract<FileDiff, { kind: 'conflicted' }> }

type Region = 'plain' | 'ours' | 'base' | 'theirs' | 'marker'

const MAX_PREVIEW_LINES = 5000
const START_MARKER = /^<{7}(?: |$)/
const BASE_MARKER = /^\|{7}(?: |$)/
const MID_MARKER = /^={7}$/
const END_MARKER = /^>{7}(?: |$)/

/** Which side of a conflict each line belongs to, read from the strict markers git writes. */
function regions(lines: string[]): { marks: Region[]; starts: number[] } {
  let region: Region = 'plain'
  const starts: number[] = []
  const marks = lines.map((line, index) => {
    if (START_MARKER.test(line)) {
      region = 'ours'
      starts.push(index)
      return 'marker'
    }
    if (BASE_MARKER.test(line) && region === 'ours') {
      region = 'base'
      return 'marker'
    }
    if (MID_MARKER.test(line) && (region === 'ours' || region === 'base')) {
      region = 'theirs'
      return 'marker'
    }
    if (END_MARKER.test(line) && region === 'theirs') {
      region = 'plain'
      return 'marker'
    }
    return region
  })
  return { marks, starts }
}

export function ConflictView({ path, diff }: Props) {
  const [busy, setBusy] = useState(false)
  const [activeConflict, setActiveConflict] = useState(-1)
  const textRef = useRef<HTMLDivElement>(null)

  const parsed = useMemo(() => {
    if (diff.text === null) return null
    const all = splitLines(diff.text).map((line) => line.replace(/\r$/, ''))
    const { marks, starts } = regions(all)
    const totalConflicts = all.filter((line) => START_MARKER.test(line)).length
    const orphanEnds = all.filter((line) => END_MARKER.test(line)).length
    const conflicts = Math.max(totalConflicts, orphanEnds)
    return {
      lines: all.slice(0, MAX_PREVIEW_LINES),
      totalLines: all.length,
      truncated: all.length > MAX_PREVIEW_LINES,
      marks: marks.slice(0, MAX_PREVIEW_LINES),
      starts: starts.filter((i) => i < MAX_PREVIEW_LINES),
      conflicts
    }
  }, [diff.text])

  const resolve = async (using: 'ours' | 'theirs' | 'working') => {
    if (busy) return
    setBusy(true)
    try {
      await run(
        'conflict.resolve',
        { path, using },
        { title: 'Could not resolve the conflict', success: `${path} resolved` }
      )
    } finally {
      setBusy(false)
    }
  }

  const confirmSide = (using: 'ours' | 'theirs', label: string) => {
    openDialog({
      kind: 'confirm',
      title: `Use ${label}?`,
      body: `This replaces ${path} with the version from ${label} and marks it resolved. Any manual edits in the file will be discarded.`,
      confirmLabel: `Use ${label}`,
      destructive: true,
      onConfirm: () => resolve(using)
    })
  }

  const jumpConflict = (delta: 1 | -1) => {
    if (!parsed || parsed.starts.length === 0) return
    const count = parsed.starts.length
    const next =
      activeConflict < 0 ? (delta > 0 ? 0 : count - 1) : (activeConflict + delta + count) % count
    setActiveConflict(next)
    const lineIndex = parsed.starts[next]
    if (lineIndex === undefined) return
    textRef.current
      ?.querySelector(`[data-conflict-line="${lineIndex}"]`)
      ?.scrollIntoView({ block: 'center' })
  }

  const heading =
    parsed === null
      ? 'Conflict in file (preview unavailable)'
      : parsed.conflicts > 0
        ? `${parsed.conflicts} conflict${parsed.conflicts === 1 ? '' : 's'} in this file`
        : 'No conflict markers left'

  return (
    <div className="conflict">
      <div className="conflict-bar">
        <GitMerge size={16} />
        <div className="conflict-summary">
          <strong>{heading}</strong>
          <span className="muted">Keep one side, or edit the file and mark it resolved.</span>
        </div>
        <div className="conflict-actions">
          {parsed && parsed.starts.length > 0 ? (
            <div className="segmented" role="group" aria-label="Conflict navigation">
              <button
                type="button"
                data-tip="Previous conflict"
                aria-label="Previous conflict"
                onClick={() => jumpConflict(-1)}
              >
                <ChevronUp size={14} />
              </button>
              <button
                type="button"
                data-tip="Next conflict"
                aria-label="Next conflict"
                onClick={() => jumpConflict(1)}
              >
                <ChevronDown size={14} />
              </button>
            </div>
          ) : null}
          <button
            type="button"
            className="button"
            disabled={busy}
            onClick={() => confirmSide('ours', diff.ours)}
          >
            Use {diff.ours}
          </button>
          <button
            type="button"
            className="button"
            disabled={busy}
            onClick={() => confirmSide('theirs', diff.theirs)}
          >
            Use {diff.theirs}
          </button>
          <button
            type="button"
            className="button"
            disabled={busy}
            onClick={() =>
              void run('workspace.openFile', { path }, { title: 'Could not open the file' })
            }
          >
            <ExternalLink size={13} /> Open in editor
          </button>
          <button
            type="button"
            className="button"
            data-variant="primary"
            disabled={busy}
            onClick={() => void resolve('working')}
          >
            <Check size={13} /> Mark as resolved
          </button>
        </div>
      </div>
      {parsed === null ? (
        <p className="diff-message">
          The file is binary, missing from the working tree, or too large to preview.
        </p>
      ) : (
        <>
          {parsed.truncated ? (
            <div className="diff-notice">
              Showing the first {MAX_PREVIEW_LINES.toLocaleString()} of{' '}
              {parsed.totalLines.toLocaleString()} lines. Open the file in an editor to inspect the
              rest.
            </div>
          ) : null}
          <div ref={textRef} className="conflict-text">
            {parsed.lines.map((line, index) => (
              <div
                // biome-ignore lint/suspicious/noArrayIndexKey: lines of one file, in order
                key={index}
                className="cl"
                data-region={parsed.marks[index]}
                data-conflict-line={parsed.marks[index] === 'marker' ? index : undefined}
              >
                <span className="ln">{index + 1}</span>
                <span className="code">{line || ' '}</span>
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  )
}
