import { describe, expect, it } from 'vitest'
import { createCheckpoint } from '../../src/worker/checkpoints'
import { compareFiles, parseRaw, rangeDiff } from '../../src/worker/compare'
import { contextOf, tempRepos, withRemote } from './context'

const make = tempRepos()

describe('parseRaw', () => {
  it('reads statuses, renames and the new blob', () => {
    const zero = '0'.repeat(40)
    const a = 'a'.repeat(40)
    const b = 'b'.repeat(40)
    const raw = [
      `:100644 100644 ${a} ${b} M`,
      'src/a.ts',
      `:000000 100644 ${zero} ${b} A`,
      'new file.txt',
      `:100644 000000 ${a} ${zero} D`,
      'gone.txt',
      `:100644 100644 ${a} ${a} R100`,
      'old.txt',
      'renamed.txt',
      ''
    ].join('\0')
    expect(parseRaw(raw)).toEqual([
      { path: 'src/a.ts', kind: 'modified', blob: b },
      { path: 'new file.txt', kind: 'added', blob: b },
      { path: 'gone.txt', kind: 'deleted', blob: null },
      { path: 'renamed.txt', oldPath: 'old.txt', kind: 'renamed', blob: a }
    ])
  })
})

describe('compare.files', () => {
  it('compares a feature branch with where it left the default branch', async () => {
    const { repo } = withRemote(make)
    repo.git('checkout', '-q', '-b', 'feature')
    repo.write('committed.txt', 'one\n')
    repo.commitAll('add committed')
    repo.write('README.md', 'hello\nworld\n')
    repo.write('untracked.txt', 'new\n')
    // The default branch moves on: the comparison must not show its commits.
    repo.git('checkout', '-q', 'main')
    repo.git('stash', '-q', '-u')
    repo.write('main-only.txt', 'm\n')
    repo.commitAll('main moves')
    repo.git('push', '-q', 'origin', 'main')
    repo.git('checkout', '-q', 'feature')
    repo.git('stash', 'pop', '-q')
    const ctx = await contextOf(repo)

    const result = await compareFiles(ctx, { base: { kind: 'branch' } })

    if (result.kind !== 'ready') throw new Error(result.reason)
    const { comparison } = result
    expect(comparison.baseLabel).toBe('main')
    expect(comparison.commits).toBe(1)
    expect(comparison.files.map(({ path, kind, additions }) => [path, kind, additions])).toEqual([
      ['README.md', 'modified', 1],
      ['committed.txt', 'added', 1],
      ['untracked.txt', 'added', 1]
    ])
    expect(comparison.files.every((file) => file.blob?.length === 40)).toBe(true)

    const diff = await rangeDiff(ctx, {
      base: comparison.base,
      target: comparison.target,
      file: { path: 'untracked.txt' }
    })
    expect(diff).toMatchObject({ kind: 'text', oldText: null, newText: 'new\n' })
    expect(repo.git('status', '--porcelain').trimEnd().split('\n').sort()).toEqual([
      ' M README.md',
      '?? untracked.txt'
    ])
  })

  it('compares the default branch with its upstream', async () => {
    const { repo } = withRemote(make)
    repo.write('local.txt', 'l\n')
    repo.commitAll('local commit')
    const ctx = await contextOf(repo)
    const result = await compareFiles(ctx, { base: { kind: 'branch' } })
    if (result.kind !== 'ready') throw new Error(result.reason)
    expect(result.comparison.baseLabel).toBe('origin/main')
    expect(result.comparison.files.map((file) => file.path)).toEqual(['local.txt'])
  })

  it('says why a branch has nothing to compare with', async () => {
    const repo = make()
    repo.write('a.txt', 'a\n')
    repo.commitAll('init')
    const ctx = await contextOf(repo)
    expect(await compareFiles(ctx, { base: { kind: 'branch' } })).toEqual({
      kind: 'unavailable',
      reason: 'main is the default branch and has no upstream to compare with.'
    })
  })

  it('shows what changed since a checkpoint, and the same tree keeps the same target', async () => {
    const repo = make()
    repo.write('a.txt', 'a\n')
    repo.commitAll('init')
    repo.write('a.txt', 'a2\n')
    const ctx = await contextOf(repo)
    const checkpoint = await createCheckpoint(ctx, { kind: 'agent', label: 'Turn' })
    repo.write('a.txt', 'a3\n')
    repo.write('b.txt', 'b\n')

    const first = await compareFiles(ctx, { base: { kind: 'rev', rev: checkpoint.id } })
    const second = await compareFiles(ctx, { base: { kind: 'rev', rev: checkpoint.id } })
    if (first.kind !== 'ready' || second.kind !== 'ready') throw new Error('unavailable')
    expect(first.comparison.files.map((file) => [file.path, file.kind])).toEqual([
      ['a.txt', 'modified'],
      ['b.txt', 'added']
    ])
    expect(second.comparison.target).toBe(first.comparison.target)

    const diff = await rangeDiff(ctx, {
      base: first.comparison.base,
      target: first.comparison.target,
      file: { path: 'a.txt' }
    })
    expect(diff).toMatchObject({ kind: 'text', oldText: 'a2\n', newText: 'a3\n' })
  })
})
