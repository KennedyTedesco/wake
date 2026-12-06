import { describe, expect, it } from 'vitest'
import { refNameError, sanitizeRefName } from './refName'

describe('sanitizeRefName', () => {
  it('strips invalid git ref sequences including chained edge cases', () => {
    expect(sanitizeRefName('feature/my change')).toBe('feature/my-change')
    expect(sanitizeRefName('@{foo}')).toBe('foo}')
    expect(sanitizeRefName('foo/.hidden')).toBe('foo/hidden')
    expect(sanitizeRefName('foo.lock.lock/bar.lock')).toBe('foo/bar')
    expect(sanitizeRefName('a/..lock/b')).toBe('a/b')
    expect(sanitizeRefName('---/.foo...')).toBe('foo')
  })

  it('rejects empty, reserved, and duplicate branch names', () => {
    expect(refNameError('   ', [])).toBeTruthy()
    expect(refNameError('@', [])).toContain('reserved')
    expect(refNameError('HEAD', [])).toContain('reserved')
    expect(refNameError('main', ['main'])).toContain('already exists')
    expect(refNameError('feat/new', ['main'])).toBeNull()
  })
})
