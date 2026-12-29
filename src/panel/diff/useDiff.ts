import { useEffect, useState } from 'react'
import type { ChangedFile, FileDiff } from '../../shared/model'
import { request } from '../lib/bridge'
import { useStore } from '../state/store'
import { highlightFile, type Token } from './highlighter'

export type DiffSource =
  | { kind: 'working'; file: ChangedFile }
  | { kind: 'commit'; sha: string; file: Pick<ChangedFile, 'path' | 'oldPath'> }
  | { kind: 'stash'; index: number; sha?: string; path: string; oldPath?: string }
  /** A file of a comparison: `base` against the working tree that `target` holds. */
  | {
      kind: 'range'
      base: string
      target: string
      /** The blob the file became. The diff loads again only when it changes. */
      blob: string | null
      /** What the base is, for the notes written on this diff. */
      of: 'branch' | 'checkpoint'
      label: string
      file: Pick<ChangedFile, 'path' | 'oldPath'>
    }

export type DiffLoad =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'ready'; diff: FileDiff }

export function sourcePath(source: DiffSource): string {
  return source.kind === 'stash' ? source.path : source.file.path
}

export function sourceOldPath(source: DiffSource): string | undefined {
  return source.kind === 'stash' ? source.oldPath : source.file.oldPath
}

function sourceKey(repoRoot: string, source: DiffSource, ignoreWhitespace: boolean): string {
  const ws = ignoreWhitespace ? 'w1' : 'w0'
  switch (source.kind) {
    case 'working':
      return `${repoRoot}\0w:${ws}:${source.file.kind}:${source.file.oldPath ?? ''}:${source.file.path}`
    case 'commit':
      return `${repoRoot}\0c:${ws}:${source.sha}:${source.file.path}`
    case 'stash':
      return `${repoRoot}\0s:${ws}:${source.sha ?? source.index}:${source.oldPath ?? ''}:${source.path}`
    case 'range':
      return `${repoRoot}\0r:${ws}:${source.base}:${source.file.oldPath ?? ''}:${source.file.path}`
  }
}

function fetchDiff(source: DiffSource, ignoreWhitespace: boolean): Promise<FileDiff> {
  switch (source.kind) {
    case 'working':
      return request('diff.working', { file: source.file, ignoreWhitespace })
    case 'commit':
      return request('diff.commit', { sha: source.sha, file: source.file, ignoreWhitespace })
    case 'stash':
      return request('diff.stash', {
        index: source.index,
        path: source.path,
        ...(source.oldPath ? { oldPath: source.oldPath } : {}),
        ignoreWhitespace
      })
    case 'range':
      return request('diff.range', {
        base: source.base,
        target: source.target,
        file: source.file,
        ignoreWhitespace
      })
  }
}

/** What makes a diff load again while its source stays the same. */
export function sourceRevision(source: DiffSource, workingRevision: number): number | string {
  if (source.kind === 'working') return workingRevision
  return source.kind === 'range' ? (source.blob ?? 'deleted') : 0
}

/**
 * Loads a file's diff. `revision` reloads it when the working tree changed; the previous diff
 * stays on screen while the new one loads, so the view never flashes.
 */
export function useDiff(
  source: DiffSource,
  revision: number | string,
  ignoreWhitespace: boolean
): DiffLoad {
  const repoRoot = useStore((state) =>
    state.repoState?.kind === 'ready' ? state.repoState.repo.root : ''
  )
  const key = sourceKey(repoRoot, source, ignoreWhitespace)
  const [state, setState] = useState<{ key: string; load: DiffLoad }>({
    key,
    load: { status: 'loading' }
  })

  // biome-ignore lint/correctness/useExhaustiveDependencies: `key` identifies `source`, `repoRoot`, and `ignoreWhitespace`
  useEffect(() => {
    let current = true
    fetchDiff(source, ignoreWhitespace).then(
      (diff) => {
        if (current) setState({ key, load: { status: 'ready', diff } })
      },
      (error: unknown) => {
        if (current) {
          setState({
            key,
            load: {
              status: 'error',
              message: error instanceof Error ? error.message : String(error)
            }
          })
        }
      }
    )
    return () => {
      current = false
    }
  }, [key, revision])

  return state.key === key ? state.load : { status: 'loading' }
}

export type Highlights = { old: Token[][] | null; new: Token[][] | null }

/** Tokenizes old and new sides independently so saves do not flash an unchanged side monochrome. */
export function useHighlights(
  newPath: string,
  oldText: string | null,
  newText: string | null,
  oldPath?: string
): Highlights {
  const [oldLines, setOldLines] = useState<Token[][] | null>(null)
  const [newLines, setNewLines] = useState<Token[][] | null>(null)
  const effectiveOldPath = oldPath ?? newPath

  useEffect(() => {
    if (oldText === null) {
      setOldLines(null)
      return
    }
    let current = true
    void highlightFile(effectiveOldPath, oldText).then((lines) => {
      if (current) setOldLines(lines)
    })
    return () => {
      current = false
    }
  }, [effectiveOldPath, oldText])

  useEffect(() => {
    if (newText === null) {
      setNewLines(null)
      return
    }
    let current = true
    void highlightFile(newPath, newText).then((lines) => {
      if (current) setNewLines(lines)
    })
    return () => {
      current = false
    }
  }, [newPath, newText])

  return { old: oldLines, new: newLines }
}
