import type { HighlightReply, HighlightRequest, Token } from './highlight-protocol'
import { languageOf } from './languages'

export type { Token }

// Past this size a file is shown without colors: tokenizing it would cost more than it helps.
const MAX_HIGHLIGHT_BYTES = 512 * 1024
const MAX_CACHE_ENTRIES = 24

let worker: Worker | null = null
let nextId = 0
const pending = new Map<number, (lines: Token[][] | null) => void>()
const cache = new Map<string, Promise<Token[][] | null>>()

function resetWorker(): void {
  if (worker) {
    worker.terminate()
    worker = null
  }
  for (const resolve of pending.values()) resolve(null)
  pending.clear()
}

function getWorker(): Worker {
  if (!worker) {
    worker = new Worker(new URL('./highlight.worker.ts', import.meta.url), { type: 'module' })
    worker.onmessage = (event: MessageEvent<HighlightReply>) => {
      pending.get(event.data.id)?.(event.data.lines)
      pending.delete(event.data.id)
    }
    worker.onerror = () => resetWorker()
    worker.onmessageerror = () => resetWorker()
  }
  return worker
}

/** Highlighted lines of a whole file, or null when its language is unknown or it is too big. */
export function highlightFile(path: string, text: string): Promise<Token[][] | null> {
  const language = languageOf(path)
  if (!language || text.length > MAX_HIGHLIGHT_BYTES) return Promise.resolve(null)
  const key = `${language}\u0000${text}`
  const cached = cache.get(key)
  if (cached) {
    // Refresh recency for LRU eviction.
    cache.delete(key)
    cache.set(key, cached)
    return cached
  }
  const { promise, resolve } = Promise.withResolvers<Token[][] | null>()
  const id = nextId++
  pending.set(id, resolve)
  try {
    const request: HighlightRequest = { id, language, text }
    getWorker().postMessage(request)
  } catch {
    pending.delete(id)
    resolve(null)
    return promise
  }
  const guarded = promise.then((lines) => {
    if (lines === null && cache.get(key) === guarded) cache.delete(key)
    return lines
  })
  cache.set(key, guarded)
  if (cache.size > MAX_CACHE_ENTRIES) {
    const oldest = cache.keys().next().value
    if (oldest !== undefined) cache.delete(oldest)
  }
  return guarded
}
