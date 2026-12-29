import { describe, expect, it } from 'vitest'
import { decodeDraft, EMPTY_DRAFT, encodeDraft } from './draft'

describe('a stored commit draft', () => {
  it('comes back as it was written', () => {
    const draft = { summary: 'fix: keep the order', description: 'Because.', amend: false }
    expect(decodeDraft(encodeDraft(draft, 'abc'), 'abc')).toEqual(draft)
    expect(decodeDraft(encodeDraft(draft, 'abc'), 'def')).toEqual(draft)
  })

  it('stores nothing for an empty draft', () => {
    expect(encodeDraft(EMPTY_DRAFT, 'abc')).toBeNull()
    expect(decodeDraft(null, 'abc')).toEqual(EMPTY_DRAFT)
  })

  it('keeps an amend only while the amended commit is still the last one', () => {
    const draft = { summary: 'feat: add the palette', description: '', amend: true }
    const stored = encodeDraft(draft, 'abc')
    expect(decodeDraft(stored, 'abc')).toEqual(draft)
    expect(decodeDraft(stored, 'def')).toEqual(EMPTY_DRAFT)
    expect(decodeDraft(stored, null)).toEqual(EMPTY_DRAFT)
  })

  it('reads a broken value as no draft', () => {
    expect(decodeDraft('{', 'abc')).toEqual(EMPTY_DRAFT)
    expect(decodeDraft('{"summary":1}', 'abc')).toEqual(EMPTY_DRAFT)
    expect(decodeDraft('null', 'abc')).toEqual(EMPTY_DRAFT)
  })
})
