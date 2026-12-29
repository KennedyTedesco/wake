import { useVirtualizer } from '@tanstack/react-virtual'
import {
  ChevronDown,
  ChevronsUpDown,
  ChevronUp,
  MessageSquarePlus,
  MoveRight,
  Plus,
  Undo2
} from 'lucide-react'
import {
  type KeyboardEvent,
  memo,
  type RefObject,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState
} from 'react'
import type { DiffLine, ParsedPatch } from '../../shared/diff/parse'
import type { DiffLayout } from '../lib/prefs'
import {
  clearNoteJump,
  type LineAnchor,
  type NoteDraft,
  type ReviewNote,
  sourceKey,
  useNotes
} from '../state/notes'
import { Checkbox } from '../ui/Checkbox'
import { Code } from './Code'
import { intralineRanges, type Range } from './intraline'
import { findMoves, type Move } from './moved'
import { NoteCard, NoteComposer } from './NoteRows'
import {
  type ChangeLine,
  EXPAND_STEP,
  type Expansion,
  findGaps,
  type Gap,
  hunkOrdinals,
  pairChangedLines,
  type Row,
  splitLines,
  splitRows,
  unifiedRows
} from './rows'
import type { Highlights } from './useDiff'

/** Review notes of this file in this diff, and how to start a new one. */
export type DiffReview = {
  notes: ReviewNote[]
  /** The note being written or edited, when it belongs to this file. */
  draft: NoteDraft | null
  begin: (anchor: LineAnchor) => void
  sourceKey?: string
  path?: string
}

/** What the diff header's arrows call to step through the changes. */
export type DiffNavigator = { next(): void; previous(): void }

/** Line selection for the Changes tab; absent for history, where nothing is selectable. */
export type LineSelection = {
  selected: ReadonlySet<number>
  /** Includes or excludes these ordinals. */
  set: (ordinals: number[], include: boolean) => void
}

type Props = {
  patch: ParsedPatch
  newText: string | null
  highlights: Highlights
  layout: DiffLayout
  wrap: boolean
  selection: LineSelection | null
  /** Discards a hunk's changed lines from the working tree. */
  onDiscardHunk?: (ordinals: number[]) => void
  /** Shows every unchanged line too, as one whole file. */
  fullFile: boolean
  /** Absent when the diff is part of a longer page, such as all files of a commit. */
  navigator: RefObject<DiffNavigator | null> | null
  /** Grows to its full height inside a parent that scrolls, instead of scrolling itself. */
  inline?: boolean
  review: DiffReview | null
}

type Side = 'old' | 'new'
type MarkEdge = 'start' | 'end' | 'both' | 'mid'

/** A diff row, or a review note shown under the lines it is about. */
type ViewRow =
  | Row
  | { kind: 'note'; key: string; note: ReviewNote }
  | { kind: 'composer'; key: string; draft: NoteDraft }

/** The number of `line` on one side, or null when the line is not on that side. */
function lineOnSide(line: DiffLine | null, side: Side): number | null {
  if (!line) return null
  if (line.type === 'context') return side === 'old' ? line.oldNo : line.newNo
  if (line.type === 'del') return side === 'old' ? line.oldNo : null
  return side === 'new' ? line.newNo : null
}

function rowLines(row: ViewRow): (DiffLine | null)[] {
  return row.kind === 'line' ? [row.line] : row.kind === 'pair' ? [row.left, row.right] : []
}

/** Lines of one side, by number, that a note covers or the person is picking. */
type LineRange = { side: Side; start: number; end: number }

/** The first and last row that show a line of `range`; the rows between belong to it too. */
function rowSpan(
  rows: readonly ViewRow[],
  range: LineRange
): { first: number; last: number } | null {
  let first = -1
  let last = -1
  rows.forEach((row, i) => {
    const inside = rowLines(row).some((line) => {
      const n = lineOnSide(line, range.side)
      return n !== null && n >= range.start && n <= range.end
    })
    if (!inside) return
    if (first < 0) first = i
    last = i
  })
  return first < 0 ? null : { first, last }
}

/** The code of a range as diff lines, `+`, `-` or a space first, so removed lines inside it show too. */
function excerptOf(rows: readonly Row[], range: LineRange): string[] {
  const span = rowSpan(rows, range)
  if (!span) return []
  const lines: string[] = []
  for (const row of rows.slice(span.first, span.last + 1)) {
    const line =
      row.kind === 'line'
        ? row.line
        : row.kind === 'pair'
          ? range.side === 'old'
            ? row.left
            : row.right
          : null
    if (line) lines.push(`${MARKER[line.type]}${line.text}`)
  }
  return lines
}

/** Where a node of a text selection sits: its row, and in the split layout the side of its half. */
function rowOf(node: Node): { index: number; half: Side | null } | null {
  const element = node instanceof Element ? node : node.parentElement
  const row = element?.closest<HTMLElement>('[data-index]')
  if (!element || !row) return null
  const half = element.closest('.half')
  return {
    index: Number(row.dataset.index),
    half: half ? (half.parentElement?.firstElementChild === half ? 'old' : 'new') : null
  }
}

function rangeLabel({ start, end }: LineRange): string {
  return start === end ? `Line ${start}` : `Lines ${start}–${end} · ${end - start + 1} lines`
}

/** The rows with each note (and the open composer) right under the last line it covers. */
function withNotes(rows: Row[], review: DiffReview | null): ViewRow[] {
  const pinned: { anchor: LineAnchor; row: ViewRow }[] = []
  for (const note of review?.notes ?? []) {
    if (note.anchor.kind !== 'lines' || note.id === review?.draft?.id) continue
    pinned.push({ anchor: note.anchor, row: { kind: 'note', key: `note:${note.id}`, note } })
  }
  const draft = review?.draft
  if (draft?.anchor.kind === 'lines') {
    const draftKey = draft.id
      ? `draft:${draft.id}`
      : `draft:new:${draft.anchor.side}:${draft.anchor.start}-${draft.anchor.end}`
    pinned.push({
      anchor: draft.anchor,
      row: { kind: 'composer', key: draftKey, draft }
    })
  }
  if (pinned.length === 0) return rows
  const after = new Map<number, ViewRow[]>()
  for (const { anchor, row } of pinned) {
    let index = 0
    rows.forEach((candidate, i) => {
      const numbers = rowLines(candidate).map((line) => lineOnSide(line, anchor.side))
      if (numbers.some((n) => n !== null && n <= anchor.end)) index = i
    })
    after.set(index, [...(after.get(index) ?? []), row])
  }
  return rows.flatMap((row, i) => [row, ...(after.get(i) ?? [])])
}

function isChanged(row: ViewRow): boolean {
  if (row.kind === 'line') return row.line.type !== 'context'
  if (row.kind === 'pair') return row.left?.type !== 'context' || row.right?.type !== 'context'
  return false
}

/** Whether a row shows `lineNo` on `side` (any line type when `anyLine`, else only changed lines). */
function showsLine(row: ViewRow, side: Side, lineNo: number, anyLine = false): boolean {
  const lines = rowLines(row)
  return lines.some((line) => {
    if (!line) return false
    if (anyLine) return lineOnSide(line, side) === lineNo
    return side === 'old'
      ? line.type === 'del' && line.oldNo === lineNo
      : line.type === 'add' && line.newNo === lineNo
  })
}

const ROW_HEIGHT = 20
const HUNK_HEIGHT = 28
const NOTE_HEIGHT = 96
const COMPOSER_HEIGHT = 168

function estimateRowHeight(row: ViewRow | undefined): number {
  if (!row) return ROW_HEIGHT
  if (row.kind === 'hunk') return HUNK_HEIGHT
  if (row.kind === 'note') return NOTE_HEIGHT
  if (row.kind === 'composer') return COMPOSER_HEIGHT
  return ROW_HEIGHT
}

export function TextDiff({
  patch,
  newText,
  highlights,
  layout,
  wrap,
  selection,
  onDiscardHunk,
  fullFile,
  navigator,
  inline = false,
  review
}: Props) {
  const [expansion, setExpansion] = useState<Expansion>({})
  const [flash, setFlash] = useState<string | null>(null)
  const [selectingSide, setSelectingSide] = useState<Side | null>(null)
  const jumpTarget = useNotes((state) => state.jumpTarget)

  const effectiveExpansion = useMemo(() => {
    if (!fullFile || newText === null || patch.isMultiSection) return expansion
    const all: Expansion = {}
    for (const gap of findGaps(patch.hunks, splitLines(newText).length)) {
      all[gap.index] = { afterPrevious: gap.lastNew - gap.firstNew + 1, beforeNext: 0 }
    }
    return all
  }, [fullFile, newText, patch, expansion])

  const baseRows = useMemo(
    () =>
      layout === 'split'
        ? splitRows(patch, newText, effectiveExpansion)
        : unifiedRows(patch, newText, effectiveExpansion),
    [patch, newText, effectiveExpansion, layout]
  )
  const rows = useMemo(() => withNotes(baseRows, review), [baseRows, review])
  const changeStarts = useMemo(() => {
    const starts: number[] = []
    let previous = false
    rows.forEach((row, index) => {
      const changed = isChanged(row)
      if (changed && !previous) starts.push(index)
      previous = changed
    })
    return starts
  }, [rows])
  const moves = useMemo(() => findMoves(patch), [patch])
  const partners = useMemo(() => pairChangedLines(patch), [patch])
  const intraline = useIntraline(partners)

  const scrollRef = useRef<HTMLDivElement>(null)
  const virtualizer = useVirtualizer({
    count: inline ? 0 : rows.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: (index) => estimateRowHeight(rows[index]),
    overscan: 40,
    getItemKey: (index) => rows[index]?.key ?? index
  })

  // Re-measure cached heights when layout or wrapping changes row metrics.
  // biome-ignore lint/correctness/useExhaustiveDependencies: re-measure explicitly on layout/wrap changes
  useEffect(() => {
    if (!inline) virtualizer.measure()
  }, [inline, layout, wrap, virtualizer])

  // Dragging over line numbers includes or excludes every line it passes, like GitHub Desktop.
  const drag = useRef<{ include: boolean } | null>(null)
  const lastGutterOrdinal = useRef<number | null>(null)
  const activeChangeRef = useRef(-1)
  const selectionRef = useRef(selection)
  selectionRef.current = selection

  // TextDiff stays mounted across saves of the same file; clear stale hunk/ordinal cursors on change.
  // biome-ignore lint/correctness/useExhaustiveDependencies: reset cursors whenever a fresh patch arrives
  useEffect(() => {
    lastGutterOrdinal.current = null
    activeChangeRef.current = -1
    setExpansion({})
  }, [patch])

  // Dragging from a line's note button picks the lines a new note is about, like GitHub.
  type Pick = { side: Side; from: number; to: number }
  const [pick, setPick] = useState<Pick | null>(null)
  const pickRef = useRef(pick)
  pickRef.current = pick
  const finishPick = useRef<(pick: Pick) => void>(() => {})
  finishPick.current = (current) => {
    if (!review) return
    const range = {
      side: current.side,
      start: Math.min(current.from, current.to),
      end: Math.max(current.from, current.to)
    }
    review.begin({ kind: 'lines', ...range, excerpt: excerptOf(baseRows, range) })
  }
  // Code selected with the mouse offers a note on its lines, from a button under the selection.
  const [selected, setSelected] = useState<(LineRange & { x: number; y: number }) | null>(null)
  const [hoveredNote, setHoveredNote] = useState<string | null>(null)
  useEffect(() => {
    const stop = () => {
      drag.current = null
      setSelectingSide(null)
      const current = pickRef.current
      if (!current) return
      pickRef.current = null
      setPick(null)
      finishPick.current(current)
    }
    const cancel = () => {
      drag.current = null
      setSelectingSide(null)
      if (!pickRef.current) return
      pickRef.current = null
      setPick(null)
    }
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape' && pickRef.current) {
        event.preventDefault()
        event.stopPropagation()
        cancel()
      }
    }
    window.addEventListener('mouseup', stop)
    window.addEventListener('blur', cancel)
    window.addEventListener('keydown', onKey, true)
    return () => {
      window.removeEventListener('mouseup', stop)
      window.removeEventListener('blur', cancel)
      window.removeEventListener('keydown', onKey, true)
    }
  }, [])

  // The ref moves with each event, not each render, so a fast drag loses no line.
  const movePick = useCallback((next: Pick) => {
    pickRef.current = next
    setPick(next)
  }, [])
  const onNoteDown = useCallback(
    (line: DiffLine, side: Side) => {
      const n = lineOnSide(line, side)
      if (n !== null) movePick({ side, from: n, to: n })
    },
    [movePick]
  )
  const onPickEnter = useCallback(
    (line: DiffLine) => {
      const current = pickRef.current
      if (!current) return
      const n = lineOnSide(line, current.side)
      if (n !== null && n !== current.to) movePick({ ...current, to: n })
    },
    [movePick]
  )
  const onSelectEnd = () => {
    setSelectingSide(null)
    const chosen = window.getSelection()
    const root = scrollRef.current
    if (
      !review ||
      !root ||
      !chosen ||
      chosen.isCollapsed ||
      chosen.rangeCount === 0 ||
      !chosen.anchorNode ||
      !chosen.focusNode
    )
      return
    if (!root.contains(chosen.anchorNode) || !root.contains(chosen.focusNode)) return
    const anchor = rowOf(chosen.anchorNode)
    const focus = rowOf(chosen.focusNode)
    if (!anchor || !focus) return
    const covered = rows
      .slice(Math.min(anchor.index, focus.index), Math.max(anchor.index, focus.index) + 1)
      .flatMap(rowLines)
    // Unified: removed lines alone are numbered as before the change, anything else as after it.
    const side: Side =
      anchor.half ?? (covered.every((line) => !line || line.type === 'del') ? 'old' : 'new')
    const numbers = covered.flatMap((line) => {
      const n = lineOnSide(line, side)
      return n === null ? [] : [n]
    })
    const box = [...chosen.getRangeAt(0).getClientRects()].at(-1)
    if (numbers.length === 0 || !box) return
    const x = Math.max(8, Math.min(box.left, window.innerWidth - 230))
    const y = Math.max(8, Math.min(box.bottom + 6, window.innerHeight - 40))
    setSelected({
      side,
      start: Math.min(...numbers),
      end: Math.max(...numbers),
      x,
      y
    })
  }
  useEffect(() => {
    if (!selected) return
    const clear = () => setSelected(null)
    const onSelectionChange = () => {
      if (window.getSelection()?.isCollapsed) clear()
    }
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        clear()
      }
    }
    document.addEventListener('selectionchange', onSelectionChange)
    window.addEventListener('scroll', clear, { capture: true, passive: true })
    window.addEventListener('keydown', onKey, true)
    return () => {
      document.removeEventListener('selectionchange', onSelectionChange)
      window.removeEventListener('scroll', clear, { capture: true })
      window.removeEventListener('keydown', onKey, true)
    }
  }, [selected])
  const noteSelection = () => {
    if (!selected) return
    window.getSelection()?.removeAllRanges()
    setSelected(null)
    finishPick.current({ side: selected.side, from: selected.start, to: selected.end })
  }

  // The range to box: the lines being picked, then the note being written, then the note under the pointer.
  const picking: LineRange | null = pick
    ? { side: pick.side, start: Math.min(pick.from, pick.to), end: Math.max(pick.from, pick.to) }
    : null
  const draftAnchor = review?.draft?.anchor
  const hoveredAnchor = review?.notes.find((note) => note.id === hoveredNote)?.anchor
  const marked =
    picking ??
    (draftAnchor?.kind === 'lines' ? draftAnchor : null) ??
    (hoveredAnchor?.kind === 'lines' ? hoveredAnchor : null)
  const markSpan = marked ? rowSpan(rows, marked) : null
  const markOf = (index: number): MarkEdge | undefined => {
    if (!markSpan || index < markSpan.first || index > markSpan.last) return undefined
    if (markSpan.first === markSpan.last) return 'both'
    return index === markSpan.first ? 'start' : index === markSpan.last ? 'end' : 'mid'
  }
  // Lines with a saved note keep a thin bar, tracking both sides independently for split view.
  const noted = useMemo(() => {
    const sides = new Map<number, { old: boolean; new: boolean }>()
    for (const note of review?.notes ?? []) {
      if (note.anchor.kind !== 'lines') continue
      const span = rowSpan(rows, note.anchor)
      for (let i = span?.first ?? 0; span && i <= span.last; i++) {
        const entry = sides.get(i) ?? { old: false, new: false }
        entry[note.anchor.side] = true
        sides.set(i, entry)
      }
    }
    return sides
  }, [rows, review?.notes])

  const onGutterDown = useCallback((line: DiffLine, shiftKey: boolean) => {
    const current = selectionRef.current
    if (!current || line.type === 'context') return
    const include = !current.selected.has(line.ordinal)
    drag.current = { include }
    if (shiftKey && lastGutterOrdinal.current !== null) {
      const from = Math.min(lastGutterOrdinal.current, line.ordinal)
      const to = Math.max(lastGutterOrdinal.current, line.ordinal)
      const range = Array.from({ length: to - from + 1 }, (_, i) => from + i)
      current.set(range, include)
    } else {
      current.set([line.ordinal], include)
    }
    lastGutterOrdinal.current = line.ordinal
  }, [])
  const onGutterEnter = useCallback((line: DiffLine) => {
    const current = selectionRef.current
    if (!current || !drag.current || line.type === 'context') return
    if (current.selected.has(line.ordinal) !== drag.current.include) {
      current.set([line.ordinal], drag.current.include)
    }
    lastGutterOrdinal.current = line.ordinal
  }, [])

  const expand = useCallback((gap: Gap, direction: 'up' | 'down' | 'all') => {
    setExpansion((current) => {
      const state = current[gap.index] ?? { afterPrevious: 0, beforeNext: 0 }
      const size = gap.lastNew - gap.firstNew + 1
      const next =
        direction === 'all'
          ? { afterPrevious: size, beforeNext: 0 }
          : direction === 'down'
            ? { ...state, afterPrevious: state.afterPrevious + EXPAND_STEP }
            : { ...state, beforeNext: state.beforeNext + EXPAND_STEP }
      return { ...current, [gap.index]: next }
    })
  }, [])

  const step = useCallback(
    (direction: 1 | -1) => {
      if (changeStarts.length === 0) return
      let nextIdx: number
      if (activeChangeRef.current >= 0 && activeChangeRef.current < changeStarts.length) {
        nextIdx = (activeChangeRef.current + direction + changeStarts.length) % changeStarts.length
      } else {
        const top = virtualizer.range?.startIndex ?? 0
        const found =
          direction === 1
            ? changeStarts.findIndex((index) => index > top)
            : changeStarts.findLastIndex((index) => index < top)
        nextIdx = found >= 0 ? found : direction === 1 ? 0 : changeStarts.length - 1
      }
      activeChangeRef.current = nextIdx
      const target = changeStarts[nextIdx]
      if (target !== undefined) {
        virtualizer.scrollToIndex(target, { align: 'start' })
        const row = rows[target]
        if (row) {
          setFlash(row.key)
          clearTimeout(flashTimer.current)
          flashTimer.current = setTimeout(() => setFlash(null), 900)
        }
      }
    },
    [changeStarts, rows, virtualizer]
  )
  useEffect(() => {
    if (!navigator) return
    navigator.current = { next: () => step(1), previous: () => step(-1) }
    return () => {
      navigator.current = null
    }
  }, [navigator, step])

  const flashTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  useEffect(() => () => clearTimeout(flashTimer.current), [])

  const jump = useCallback(
    (side: Side, lineNo: number, anyLine = false) => {
      const index = rows.findIndex((row) => showsLine(row, side, lineNo, anyLine))
      const row = rows[index]
      if (!row) return
      if (inline) {
        scrollRef.current
          ?.querySelector(`[data-index="${index}"]`)
          ?.scrollIntoView({ block: 'center' })
      } else {
        virtualizer.scrollToIndex(index, { align: 'center' })
      }
      setFlash(row.key)
      clearTimeout(flashTimer.current)
      flashTimer.current = setTimeout(() => setFlash(null), 1400)
    },
    [rows, virtualizer, inline]
  )

  // Deep-link jump when the person clicks a note in the NotesTray.
  useEffect(() => {
    if (!jumpTarget || !review?.path || !review.sourceKey) return
    if (jumpTarget.path !== review.path || sourceKey(jumpTarget.source) !== review.sourceKey) return
    if (jumpTarget.side && jumpTarget.line !== undefined) {
      jump(jumpTarget.side, jumpTarget.line, true)
    }
    clearNoteJump(jumpTarget.nonce)
  }, [jumpTarget, review?.path, review?.sourceKey, jump])

  const onKeyDown = (event: KeyboardEvent) => {
    // Note composers sit inside the diff: their letters are text, not shortcuts.
    if (event.target instanceof HTMLTextAreaElement || event.target instanceof HTMLInputElement)
      return
    if (event.metaKey || event.ctrlKey) return
    const nextKey =
      (!event.altKey && event.key === 'n') || (event.altKey && event.key === 'ArrowDown')
    const previousKey =
      (!event.altKey && event.key === 'p') || (event.altKey && event.key === 'ArrowUp')
    if (!nextKey && !previousKey) return
    event.preventDefault()
    step(nextKey ? 1 : -1)
  }

  const reviewing = review !== null
  const renderRow = (row: ViewRow, index: number, measure?: (node: Element | null) => void) => {
    const isLine = row.kind === 'line' || row.kind === 'pair'
    const mark = isLine ? markOf(index) : undefined
    const notedSides = isLine ? noted.get(index) : undefined
    const noteId = row.kind === 'note' ? row.note.id : null
    const unifiedNoted = row.kind === 'line' && notedSides && (notedSides.old || notedSides.new)
    return (
      // biome-ignore lint/a11y/noStaticElementInteractions: hovering a note card shows the lines it is about
      <div
        key={row.key}
        className={inline ? 'diff-row' : undefined}
        data-index={index}
        data-flash={flash === row.key || undefined}
        data-mark={row.kind === 'line' ? mark : undefined}
        data-noted={unifiedNoted ? (notedSides.new ? 'new' : 'old') : undefined}
        ref={measure}
        onMouseEnter={noteId ? () => setHoveredNote(noteId) : undefined}
        onMouseLeave={noteId ? () => setHoveredNote(null) : undefined}
      >
        {row.kind === 'hunk' ? (
          <HunkHeader
            row={row}
            selection={selection}
            onDiscardHunk={onDiscardHunk}
            canExpand={newText !== null && !fullFile}
            onExpand={expand}
          />
        ) : row.kind === 'note' ? (
          <NoteCard note={row.note} />
        ) : row.kind === 'composer' ? (
          <NoteComposer draft={row.draft} />
        ) : row.kind === 'line' ? (
          <UnifiedLine
            line={row.line}
            highlights={highlights}
            ranges={intraline(row.line)}
            move={row.line.type === 'context' ? undefined : moves.get(row.line.ordinal)}
            onJump={jump}
            selected={isSelected(row.line, selection)}
            selectable={selection !== null}
            onGutterDown={onGutterDown}
            onGutterEnter={onGutterEnter}
            reviewing={reviewing}
            onNoteDown={onNoteDown}
            onPickEnter={onPickEnter}
          />
        ) : (
          <SplitLine
            row={row}
            highlights={highlights}
            intraline={intraline}
            moves={moves}
            onJump={jump}
            selection={selection}
            onGutterDown={onGutterDown}
            onGutterEnter={onGutterEnter}
            reviewing={reviewing}
            onNoteDown={onNoteDown}
            onPickEnter={onPickEnter}
            oldMark={marked?.side === 'old' ? mark : undefined}
            newMark={marked?.side === 'new' ? mark : undefined}
            oldNoted={Boolean(notedSides?.old)}
            newNoted={Boolean(notedSides?.new)}
            onSelectStartSide={setSelectingSide}
          />
        )}
      </div>
    )
  }

  const chips = picking ? (
    <output className="pick-chip" data-at="bottom">
      <MessageSquarePlus size={13} />
      {rangeLabel(picking)}
      <span className="pick-chip-hint">Release to write a note · Esc to cancel</span>
    </output>
  ) : selected ? (
    <button
      type="button"
      className="pick-chip"
      style={{ insetInlineStart: selected.x, insetBlockStart: selected.y }}
      // Keeps the text selection alive until the click lands.
      onMouseDown={(event) => event.preventDefault()}
      onClick={noteSelection}
    >
      <MessageSquarePlus size={13} />
      Add a note
      <span className="pick-chip-hint">{rangeLabel(selected)}</span>
    </button>
  ) : null

  if (inline) {
    return (
      <>
        {/* biome-ignore lint/a11y/noStaticElementInteractions: a text selection ends here and offers a note */}
        <div
          ref={scrollRef}
          className="diff-inline"
          data-layout={layout}
          data-wrap={wrap || undefined}
          data-picking={picking ? true : undefined}
          data-selecting-side={selectingSide ?? undefined}
          onMouseUp={onSelectEnd}
        >
          {rows.map((row, index) => renderRow(row, index))}
        </div>
        {chips}
      </>
    )
  }

  const items = virtualizer.getVirtualItems()
  return (
    <>
      <div
        ref={scrollRef}
        className="diff-scroll"
        role="region"
        aria-label="Diff"
        // biome-ignore lint/a11y/noNoninteractiveTabindex: a scrolling region must take focus to scroll by keyboard
        tabIndex={0}
        onKeyDown={onKeyDown}
        onMouseUp={onSelectEnd}
        data-layout={layout}
        data-wrap={wrap || undefined}
        data-selectable={selection ? true : undefined}
        data-picking={picking ? true : undefined}
        data-selecting-side={selectingSide ?? undefined}
      >
        <div className="diff-canvas" style={{ height: virtualizer.getTotalSize() }}>
          <div
            className="diff-window"
            style={{ transform: `translateY(${items[0]?.start ?? 0}px)` }}
          >
            {items.map((item) => {
              const row = rows[item.index]
              return row ? renderRow(row, item.index, virtualizer.measureElement) : null
            })}
          </div>
        </div>
      </div>
      {chips}
    </>
  )
}

function isSelected(line: DiffLine, selection: LineSelection | null): boolean {
  return line.type !== 'context' && selection !== null && selection.selected.has(line.ordinal)
}

/** Word-level ranges for a changed line, computed once per line pair. */
function useIntraline(partners: Map<number, ChangeLine>) {
  return useMemo(() => {
    const cache = new Map<number, Range[] | null>()
    return (line: DiffLine): Range[] | undefined => {
      if (line.type === 'context') return undefined
      if (!cache.has(line.ordinal)) {
        const partner = partners.get(line.ordinal)
        const result = partner
          ? line.type === 'del'
            ? intralineRanges(line.text, partner.text)
            : intralineRanges(partner.text, line.text)
          : null
        if (partner && result) {
          cache.set(line.type === 'del' ? line.ordinal : partner.ordinal, result.before)
          cache.set(line.type === 'del' ? partner.ordinal : line.ordinal, result.after)
        } else {
          cache.set(line.ordinal, null)
        }
      }
      return cache.get(line.ordinal) ?? undefined
    }
  }, [partners])
}

function tokensOf(line: DiffLine, highlights: Highlights) {
  return line.type === 'del' ? highlights.old?.[line.oldNo - 1] : highlights.new?.[line.newNo - 1]
}

const MARKER = { add: '+', del: '-', context: ' ' } as const

type LineHandlers = {
  onGutterDown: (line: DiffLine, shiftKey: boolean) => void
  onGutterEnter: (line: DiffLine) => void
}

type NoteHandlers = {
  /** Whether notes can be added: the person sees the note button on hover. */
  reviewing: boolean
  onNoteDown: (line: DiffLine, side: Side) => void
  onPickEnter: (line: DiffLine) => void
}

/** The "+" that starts a note on a line; drag it over more lines to note a range. */
function NoteButton({
  line,
  side,
  onNoteDown
}: {
  line: DiffLine
  side: Side
  onNoteDown: NoteHandlers['onNoteDown']
}) {
  return (
    <button
      type="button"
      className="note-add"
      tabIndex={-1}
      data-tip="Add a note for the agent (drag to pick more lines)"
      aria-label="Add a note on this line"
      onMouseDown={(event) => {
        if (event.button !== 0) return
        event.preventDefault()
        // It sits in the gutter, whose own mouse down includes or excludes the line.
        event.stopPropagation()
        onNoteDown(line, side)
      }}
    >
      <Plus size={12} strokeWidth={2.5} />
    </button>
  )
}

type JumpHandler = (side: Side, lineNo: number) => void

/** On the first line of moved code: where it went, or came from, as a link to that place. */
function MoveTag({
  line,
  move,
  onJump
}: {
  line: DiffLine
  move: Move | undefined
  onJump: JumpHandler
}) {
  if (!move?.runStart || line.type === 'context') return null
  const lines = move.runLength === 1 ? 'line' : `${move.runLength} lines`
  const label =
    line.type === 'del'
      ? `Moved ${lines} to ${move.otherLine}`
      : `Moved ${lines} from ${move.otherLine}`
  return (
    <button
      type="button"
      className="move-tag"
      data-tip={`Show line ${move.otherLine}`}
      onClick={() => onJump(line.type === 'del' ? 'new' : 'old', move.otherLine)}
    >
      <MoveRight size={11} />
      {label}
    </button>
  )
}

const UnifiedLine = memo(function UnifiedLine({
  line,
  highlights,
  ranges,
  move,
  onJump,
  selected,
  selectable,
  onGutterDown,
  onGutterEnter,
  reviewing,
  onNoteDown,
  onPickEnter
}: {
  line: DiffLine
  highlights: Highlights
  ranges: Range[] | undefined
  move: Move | undefined
  onJump: JumpHandler
  selected: boolean
  selectable: boolean
} & LineHandlers &
  NoteHandlers) {
  const changed = line.type !== 'context'
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: extends a note range while the pointer drags
    <div
      className="dl"
      data-type={line.type}
      data-selected={(selectable && changed && selected) || undefined}
      data-moved={move ? true : undefined}
      onMouseEnter={reviewing ? () => onPickEnter(line) : undefined}
    >
      {/* biome-ignore lint/a11y/noStaticElementInteractions: a pointer shortcut; keyboard users use the hunk and file toggles */}
      <span
        className="gutter"
        data-clickable={(selectable && changed) || undefined}
        data-tip={
          selectable && changed
            ? selected
              ? 'Exclude this line from the commit (Shift+click for a range)'
              : 'Include this line in the commit (Shift+click for a range)'
            : undefined
        }
        onMouseDown={(event) => {
          if (event.button !== 0) return
          event.preventDefault()
          onGutterDown(line, event.shiftKey)
        }}
        onMouseEnter={() => onGutterEnter(line)}
      >
        <span className="ln">{line.type === 'add' ? '' : line.oldNo}</span>
        <span className="ln">{line.type === 'del' ? '' : line.newNo}</span>
        {reviewing ? (
          <NoteButton
            line={line}
            side={line.type === 'del' ? 'old' : 'new'}
            onNoteDown={onNoteDown}
          />
        ) : null}
      </span>
      <span className="marker">{MARKER[line.type]}</span>
      <Code
        text={line.text}
        tokens={tokensOf(line, highlights)}
        ranges={move ? undefined : ranges}
      />
      <MoveTag line={line} move={move} onJump={onJump} />
      {line.noNewline ? (
        <span className="eof" data-tip="No newline at end of file">
          ⏎̸
        </span>
      ) : null}
    </div>
  )
})

const SplitLine = memo(function SplitLine({
  row,
  highlights,
  intraline,
  moves,
  onJump,
  selection,
  onGutterDown,
  onGutterEnter,
  reviewing,
  onNoteDown,
  onPickEnter,
  oldMark,
  newMark,
  oldNoted,
  newNoted,
  onSelectStartSide
}: {
  row: Extract<Row, { kind: 'pair' }>
  highlights: Highlights
  intraline: (line: DiffLine) => Range[] | undefined
  moves: Map<number, Move>
  onJump: JumpHandler
  selection: LineSelection | null
  oldMark: MarkEdge | undefined
  newMark: MarkEdge | undefined
  oldNoted: boolean
  newNoted: boolean
  onSelectStartSide: (side: Side) => void
} & LineHandlers &
  NoteHandlers) {
  const side = (
    line: DiffLine | null,
    which: 'left' | 'right',
    mark: MarkEdge | undefined,
    isNoted: boolean
  ) => {
    const noteSide: Side = which === 'left' ? 'old' : 'new'
    if (!line) {
      return (
        <div
          className="half"
          data-side={noteSide}
          data-type="empty"
          data-mark={mark}
          data-noted={isNoted ? noteSide : undefined}
        />
      )
    }
    const changed = line.type !== 'context'
    const selected = isSelected(line, selection)
    const move = line.type === 'context' ? undefined : moves.get(line.ordinal)
    const number =
      which === 'left'
        ? line.type === 'add'
          ? ''
          : line.oldNo
        : line.type === 'del'
          ? ''
          : line.newNo
    return (
      // biome-ignore lint/a11y/noStaticElementInteractions: extends a note range while the pointer drags
      <div
        className="half"
        data-side={noteSide}
        data-type={line.type}
        data-selected={(selection && changed && selected) || undefined}
        data-moved={move ? true : undefined}
        data-mark={mark}
        data-noted={isNoted ? noteSide : undefined}
        onMouseDown={(event) => {
          if (event.button === 0) onSelectStartSide(noteSide)
        }}
        onMouseEnter={reviewing ? () => onPickEnter(line) : undefined}
      >
        {/* biome-ignore lint/a11y/noStaticElementInteractions: a pointer shortcut; keyboard users use the hunk and file toggles */}
        <span
          className="gutter"
          data-clickable={(selection && changed) || undefined}
          data-tip={
            selection && changed
              ? selected
                ? 'Exclude this line from the commit (Shift+click for a range)'
                : 'Include this line in the commit (Shift+click for a range)'
              : undefined
          }
          onMouseDown={(event) => {
            if (event.button !== 0) return
            event.preventDefault()
            event.stopPropagation()
            onGutterDown(line, event.shiftKey)
          }}
          onMouseEnter={() => onGutterEnter(line)}
        >
          <span className="ln">{number}</span>
          {reviewing ? <NoteButton line={line} side={noteSide} onNoteDown={onNoteDown} /> : null}
        </span>
        <span className="marker">{MARKER[line.type]}</span>
        <Code
          text={line.text}
          tokens={tokensOf(line, highlights)}
          ranges={move ? undefined : intraline(line)}
        />
        <MoveTag line={line} move={move} onJump={onJump} />
        {line.noNewline ? (
          <span className="eof" data-tip="No newline at end of file">
            ⏎̸
          </span>
        ) : null}
      </div>
    )
  }
  return (
    <div className="pair">
      {side(row.left, 'left', oldMark, oldNoted)}
      {side(row.right, 'right', newMark, newNoted)}
    </div>
  )
})

function HunkHeader({
  row,
  selection,
  onDiscardHunk,
  canExpand,
  onExpand
}: {
  row: Extract<Row, { kind: 'hunk' }>
  selection: LineSelection | null
  onDiscardHunk?: (ordinals: number[]) => void
  canExpand: boolean
  onExpand: (gap: Gap, direction: 'up' | 'down' | 'all') => void
}) {
  const { hunk, gap, hidden } = row
  const ordinals = hunk ? hunkOrdinals(hunk) : []
  const chosen = selection
    ? ordinals.filter((ordinal) => selection.selected.has(ordinal)).length
    : 0
  const state = chosen === 0 ? 'off' : chosen === ordinals.length ? 'on' : 'mixed'
  const isTop = gap?.index === 0
  const isBottom = hunk === null

  return (
    <div className="hunk" data-state={selection && hunk ? state : undefined}>
      <span className="hunk-gutter">
        {canExpand && gap && hidden > 0 ? (
          hidden <= EXPAND_STEP ? (
            <button
              type="button"
              className="expand"
              data-tip={`Show ${hidden} hidden lines`}
              aria-label={`Show ${hidden} hidden lines`}
              onClick={() => onExpand(gap, 'all')}
            >
              <ChevronsUpDown size={13} />
            </button>
          ) : (
            <>
              {!isTop ? (
                <button
                  type="button"
                  className="expand"
                  data-tip="Show more lines below"
                  aria-label="Show more lines below"
                  onClick={() => onExpand(gap, 'down')}
                >
                  <ChevronDown size={13} />
                </button>
              ) : null}
              {!isBottom ? (
                <button
                  type="button"
                  className="expand"
                  data-tip="Show more lines above"
                  aria-label="Show more lines above"
                  onClick={() => onExpand(gap, 'up')}
                >
                  <ChevronUp size={13} />
                </button>
              ) : null}
            </>
          )
        ) : null}
      </span>
      {selection && hunk ? (
        <Checkbox
          state={state}
          label={
            state === 'on' ? 'Exclude this hunk from the commit' : 'Include this hunk in the commit'
          }
          onChange={(next) => selection.set(ordinals, next)}
        />
      ) : null}
      {hunk ? (
        <span className="hunk-text">
          <span className="hunk-range">
            @@ -{hunk.oldStart},{hunk.oldCount} +{hunk.newStart},{hunk.newCount} @@
          </span>
          {hunk.section ? <span className="hunk-section">{hunk.section}</span> : null}
        </span>
      ) : (
        <span className="hunk-text">
          {hidden} more unchanged {hidden === 1 ? 'line' : 'lines'}
        </span>
      )}
      {onDiscardHunk && hunk && ordinals.length > 0 ? (
        <button
          type="button"
          className="hunk-discard"
          data-tip="Discard this hunk's changes"
          aria-label="Discard this hunk"
          onClick={() => onDiscardHunk(ordinals)}
        >
          <Undo2 size={11} />
          Discard
        </button>
      ) : null}
    </div>
  )
}
