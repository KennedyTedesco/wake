// Which files the person marked as viewed in the Review tab. A mark holds the blob the file had
// then, so a file that changes afterwards counts as not viewed again. Kept in localStorage per
// repository, so the sidebar and the tab share it.
import { create } from 'zustand'
import type { CompareFile } from '../../shared/model'

const KEY_PREFIX = 'wake.viewed:'
// Marks pile up over the life of a repository: the oldest ones go first.
const MAX_MARKS = 2000
const DELETED = 'deleted'

type ViewedState = { root: string | null; marks: Record<string, string> }

export const useViewed = create<ViewedState>(() => ({ root: null, marks: {} }))

function read(root: string): Record<string, string> {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(KEY_PREFIX + root) ?? '{}')
    return stored && typeof stored === 'object' ? (stored as Record<string, string>) : {}
  } catch {
    return {}
  }
}

window.addEventListener('storage', (event) => {
  const { root } = useViewed.getState()
  if (root && (event.key === null || event.key === KEY_PREFIX + root)) {
    useViewed.setState({ marks: read(root) })
  }
})

export function openViewed(root: string | null): void {
  if (useViewed.getState().root === root) return
  useViewed.setState({ root, marks: root ? read(root) : {} })
}

export function isViewed(marks: Record<string, string>, file: CompareFile): boolean {
  return marks[file.path] === (file.blob ?? DELETED)
}

export function setViewed(files: readonly CompareFile[], viewed: boolean): void {
  const { root, marks } = useViewed.getState()
  if (!root) return
  const next = { ...marks }
  for (const file of files) {
    // Deleting first moves a mark that is set again to the end, the newest place.
    delete next[file.path]
    if (viewed) next[file.path] = file.blob ?? DELETED
  }
  const paths = Object.keys(next)
  for (const path of paths.slice(0, Math.max(0, paths.length - MAX_MARKS))) delete next[path]
  useViewed.setState({ marks: next })
  try {
    localStorage.setItem(KEY_PREFIX + root, JSON.stringify(next))
  } catch {
    // Without storage the marks last for the session.
  }
}
