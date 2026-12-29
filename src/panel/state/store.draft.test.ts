import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { RepoSnapshot } from '../../shared/model'
import { draftKey, encodeDraft } from './draft'

const ROOT = '/repo'
const HEAD = 'abc'
const stored = new Map<string, string>()
const writes: string[] = []
type StorageListener = (event: { key: string | null; newValue: string | null }) => void
const storageListeners: StorageListener[] = []
let store: typeof import('./store')

beforeAll(async () => {
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => {
      writes.push(key)
      stored.set(key, value)
    },
    removeItem: (key: string) => void stored.delete(key)
  })
  vi.stubGlobal('window', {
    addEventListener: (type: string, listener: StorageListener) => {
      if (type === 'storage') storageListeners.push(listener)
    }
  })
  store = await import('./store')
})

beforeEach(() => {
  stored.clear()
  writes.length = 0
  const repo = { root: ROOT, lastCommit: { sha: HEAD } } as RepoSnapshot
  store.useStore.setState({
    repoState: { kind: 'ready', repo },
    draft: { summary: '', description: '', amend: false }
  })
})

/** What the browser does in every other page of the plugin after a write. */
function otherPageWrote(key: string, newValue: string | null) {
  for (const listener of storageListeners) listener({ key, newValue })
}

describe('the commit draft in storage', () => {
  it('is saved as the person writes, and removed when it is empty again', () => {
    store.setDraft({ summary: 'fix: keep the order' })
    expect(stored.get(draftKey(ROOT))).toBe(
      encodeDraft({ summary: 'fix: keep the order', description: '', amend: false }, HEAD)
    )
    store.setDraft({ summary: '' })
    expect(stored.has(draftKey(ROOT))).toBe(false)
  })

  it('follows what the other page wrote, without writing it back', () => {
    const draft = { summary: 'feat: add the palette', description: 'Ranked.', amend: false }
    const value = encodeDraft(draft, HEAD)
    stored.set(draftKey(ROOT), value ?? '')
    otherPageWrote(draftKey(ROOT), value)
    expect(store.useStore.getState().draft).toEqual(draft)
    expect(writes).toEqual([])
  })

  it('ignores the draft of another repository', () => {
    otherPageWrote(
      draftKey('/other'),
      encodeDraft({ summary: 'x', description: '', amend: false }, HEAD)
    )
    expect(store.useStore.getState().draft.summary).toBe('')
  })
})
