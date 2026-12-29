// The commit message being written, kept in localStorage per repository. Orca closes a hidden
// panel page without notice, and the sidebar and the tab are two pages that show one draft.
export type Draft = { summary: string; description: string; amend: boolean }

export const EMPTY_DRAFT: Draft = { summary: '', description: '', amend: false }

const KEY_PREFIX = 'wake.draft:'

export function draftKey(root: string): string {
  return KEY_PREFIX + root
}

/** What to store for `draft`, or null for an empty one. `headSha` is the commit an amend replaces. */
export function encodeDraft(draft: Draft, headSha: string | null): string | null {
  if (!draft.summary && !draft.description && !draft.amend) return null
  return JSON.stringify({
    summary: draft.summary,
    description: draft.description,
    amendOf: draft.amend ? headSha : null
  })
}

/**
 * The stored draft. One that amends a commit that is no longer the last commit is dropped: its
 * message belongs to that commit, and as a new commit it would repeat it.
 */
export function decodeDraft(stored: string | null, headSha: string | null): Draft {
  if (!stored) return EMPTY_DRAFT
  try {
    const value: unknown = JSON.parse(stored)
    if (!value || typeof value !== 'object') return EMPTY_DRAFT
    const { summary, description, amendOf } = value as Record<string, unknown>
    if (typeof summary !== 'string' || typeof description !== 'string') return EMPTY_DRAFT
    if (typeof amendOf === 'string') {
      return amendOf === headSha ? { summary, description, amend: true } : EMPTY_DRAFT
    }
    return { summary, description, amend: false }
  } catch {
    return EMPTY_DRAFT
  }
}

export function loadDraft(root: string, headSha: string | null): Draft {
  try {
    return decodeDraft(localStorage.getItem(draftKey(root)), headSha)
  } catch {
    return EMPTY_DRAFT
  }
}

export function saveDraft(root: string, draft: Draft, headSha: string | null): void {
  const key = draftKey(root)
  const encoded = encodeDraft(draft, headSha)
  try {
    if (encoded === null) localStorage.removeItem(key)
    // An equal value is not written again: the other page would answer each write with its own.
    else if (localStorage.getItem(key) !== encoded) localStorage.setItem(key, encoded)
  } catch {
    // Without storage the draft lasts for the session.
  }
}
