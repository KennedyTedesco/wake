const WORD_BREAK = /[\s/._-]/

/**
 * How well `text` answers `query`. Lower is better: 0 for a prefix, 1 for the start of a word,
 * 2 inside a word, then 3 and up for letters in order with gaps. Null when it does not match.
 */
export function matchScore(text: string, query: string): number | null {
  const hay = text.toLowerCase()
  const needle = query.trim().toLowerCase()
  if (!needle) return 0
  const at = hay.indexOf(needle)
  if (at === 0) return 0
  if (at > 0) return WORD_BREAK.test(hay[at - 1] ?? '') ? 1 : 2
  let matched = 0
  let gaps = 0
  let last = -1
  for (let index = 0; index < hay.length && matched < needle.length; index++) {
    if (hay[index] !== needle[matched]) continue
    if (last >= 0 && index !== last + 1) gaps++
    last = index
    matched++
  }
  return matched === needle.length ? 3 + gaps : null
}

/** The items that match `query`, best first. Equal scores keep the order they came in. */
export function rank<T>(items: readonly T[], query: string, textOf: (item: T) => string): T[] {
  if (!query.trim()) return [...items]
  const scored: { item: T; score: number; index: number }[] = []
  items.forEach((item, index) => {
    const score = matchScore(textOf(item), query)
    if (score !== null) scored.push({ item, score, index })
  })
  return scored.sort((a, b) => a.score - b.score || a.index - b.index).map((entry) => entry.item)
}
