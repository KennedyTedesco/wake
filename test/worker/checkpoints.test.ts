import { existsSync, utimesSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  CHECKPOINT_REF,
  createCheckpoint,
  listCheckpoints,
  restoreCheckpoint
} from '../../src/worker/checkpoints'
import { discardChanges, discardLines } from '../../src/worker/commit'
import { workingDiff } from '../../src/worker/diff'
import { readDetails } from '../../src/worker/history'
import { contextOf, tempRepos } from './context'

const make = tempRepos()

/** A repository with tracked, staged, untracked, deleted and ignored files. */
function dirtyRepo() {
  const repo = make()
  repo.write('a.txt', 'a\n')
  repo.write('keep.txt', 'keep\n')
  repo.write('.gitignore', 'ignored/\n')
  repo.commitAll('init')
  repo.write('a.txt', 'a2\n')
  repo.write('new.txt', 'new\n')
  repo.write('staged.txt', 'staged\n')
  repo.git('add', 'staged.txt')
  repo.git('rm', '-q', '--cached', 'keep.txt')
  repo.write('ignored/cache', 'x\n')
  return repo
}

describe('checkpoint.create', () => {
  it('saves a file that changed in the same second as the index, with the same size', async () => {
    const repo = make()
    // Without ctime, size and mtime are all that git's stat check has: the test controls both.
    repo.git('config', 'core.trustctime', 'false')
    const then = new Date(Date.now() - 60_000)
    const file = join(repo.root, 'a.txt')
    repo.write('a.txt', 'one\n')
    utimesSync(file, then, then)
    repo.commitAll('init')
    // The index is as old as the file, so git cannot trust the file's stat data.
    utimesSync(join(repo.root, '.git', 'index'), then, then)
    repo.write('a.txt', 'two\n')
    utimesSync(file, then, then)
    const ctx = await contextOf(repo)

    const checkpoint = await createCheckpoint(ctx, { kind: 'manual', label: 'Saved by you' })

    expect(repo.git('show', `${checkpoint.id}:a.txt`)).toBe('two\n')
  })

  it('saves tracked and untracked files without touching the index or the status', async () => {
    const repo = dirtyRepo()
    const ctx = await contextOf(repo)
    const before = repo.git('status', '--porcelain')

    const checkpoint = await createCheckpoint(ctx, { kind: 'manual', label: 'Saved by you' })

    expect(repo.git('status', '--porcelain')).toBe(before)
    expect(repo.git('ls-tree', '-r', '--name-only', checkpoint.id).trim().split('\n')).toEqual([
      '.gitignore',
      'a.txt',
      'keep.txt',
      'new.txt',
      'staged.txt'
    ])
    expect(repo.git('show', `${checkpoint.id}:a.txt`)).toBe('a2\n')
    expect(checkpoint).toMatchObject({
      kind: 'manual',
      label: 'Saved by you',
      branch: 'main',
      headSha: repo.git('rev-parse', 'HEAD').trim(),
      fileCount: 3,
      skipped: 0
    })
  })

  it('lists the newest first and folds two checkpoints of the same tree into one', async () => {
    const repo = dirtyRepo()
    const ctx = await contextOf(repo)
    const first = await createCheckpoint(ctx, { kind: 'manual', label: 'One' })
    const same = await createCheckpoint(ctx, { kind: 'discard', label: 'Same tree' })
    repo.write('a.txt', 'a3\n')
    const second = await createCheckpoint(ctx, { kind: 'agent', label: 'Two' })

    expect(same.id).toBe(first.id)
    const list = await listCheckpoints(ctx)
    expect(list.map((item) => [item.id, item.label, item.kind])).toEqual([
      [second.id, 'Two', 'agent'],
      [first.id, 'One', 'manual']
    ])
  })

  it('works on a branch without commits', async () => {
    const repo = make()
    repo.write('a.txt', 'a\n')
    const ctx = await contextOf(repo)
    const checkpoint = await createCheckpoint(ctx, { kind: 'manual', label: 'First' })
    expect(checkpoint.headSha).toBeNull()
    expect(checkpoint.fileCount).toBe(1)
    expect((await readDetails(ctx, { sha: checkpoint.id })).files).toEqual([
      { path: 'a.txt', kind: 'added', additions: 1, deletions: 0 }
    ])
  })

  it('leaves a large untracked file out, unless the checkpoint protects that file', async () => {
    const repo = dirtyRepo()
    repo.write('big.bin', 'x'.repeat(4000))
    const ctx = await contextOf(repo)

    const without = await createCheckpoint(ctx, {
      kind: 'manual',
      label: 'Small',
      maxUntrackedBytes: 1000
    })
    expect(without.skipped).toBe(1)
    expect(repo.git('ls-tree', '-r', '--name-only', without.id)).not.toContain('big.bin')

    repo.write('a.txt', 'a4\n')
    const withBig = await createCheckpoint(ctx, {
      kind: 'discard',
      label: 'Protect',
      maxUntrackedBytes: 1000,
      include: ['big.bin']
    })
    expect(repo.git('ls-tree', '-r', '--name-only', withBig.id)).toContain('big.bin')
  })

  it('keeps the checkpoints of each linked worktree apart', async () => {
    const repo = dirtyRepo()
    const other = join(repo.root, '..', `wake-wt-${Date.now()}`)
    repo.git('worktree', 'add', '-q', other, '-b', 'feature')
    try {
      const main = await contextOf(repo)
      const linked = await contextOf({ ...repo, root: other })
      await createCheckpoint(main, { kind: 'manual', label: 'Main' })
      expect(await listCheckpoints(linked)).toEqual([])
      expect((await listCheckpoints(main)).map((item) => item.label)).toEqual(['Main'])
    } finally {
      repo.git('worktree', 'remove', '--force', other)
    }
  })
})

describe('checkpoint.restore', () => {
  it('puts the whole working tree back and can be undone', async () => {
    const repo = dirtyRepo()
    const ctx = await contextOf(repo)
    const checkpoint = await createCheckpoint(ctx, { kind: 'manual', label: 'Good state' })
    repo.write('a.txt', 'broken\n')
    repo.write('extra.txt', 'extra\n')
    repo.git('rm', '-q', '-f', 'staged.txt')

    const result = await restoreCheckpoint(ctx, { id: checkpoint.id })

    expect(result.ok).toBe(true)
    expect(repo.read('a.txt')).toBe('a2\n')
    expect(repo.read('new.txt')).toBe('new\n')
    expect(repo.read('staged.txt')).toBe('staged\n')
    expect(existsSync(join(repo.root, 'extra.txt'))).toBe(false)
    expect(repo.read('ignored/cache')).toBe('x\n')
    expect(repo.git('rev-parse', '--abbrev-ref', 'HEAD').trim()).toBe('main')
    expect(repo.git('status', '--porcelain').trimEnd().split('\n').sort()).toEqual([
      ' M a.txt',
      '?? new.txt',
      '?? staged.txt'
    ])

    if (!result.ok) throw new Error('restore failed')
    await restoreCheckpoint(ctx, { id: result.value.checkpoint })
    expect(repo.read('a.txt')).toBe('broken\n')
    expect(repo.read('extra.txt')).toBe('extra\n')
    expect(existsSync(join(repo.root, 'staged.txt'))).toBe(false)
  })

  it('restores only the given paths, and removes a path the checkpoint does not hold', async () => {
    const repo = dirtyRepo()
    const ctx = await contextOf(repo)
    const checkpoint = await createCheckpoint(ctx, { kind: 'manual', label: 'Good state' })
    repo.write('a.txt', 'broken\n')
    repo.write('new.txt', 'changed\n')
    repo.write('later.txt', 'later\n')

    const result = await restoreCheckpoint(ctx, {
      id: checkpoint.id,
      paths: ['a.txt', 'later.txt']
    })

    expect(result.ok).toBe(true)
    expect(repo.read('a.txt')).toBe('a2\n')
    expect(repo.read('new.txt')).toBe('changed\n')
    expect(existsSync(join(repo.root, 'later.txt'))).toBe(false)
  })

  it('refuses an id that is not a checkpoint, and a path outside the repository', async () => {
    const repo = dirtyRepo()
    const ctx = await contextOf(repo)
    const head = repo.git('rev-parse', 'HEAD').trim()
    await expect(restoreCheckpoint(ctx, { id: head })).rejects.toThrow(/no longer exists/)
    const checkpoint = await createCheckpoint(ctx, { kind: 'manual', label: 'x' })
    await expect(
      restoreCheckpoint(ctx, { id: checkpoint.id, paths: ['../outside.txt'] })
    ).rejects.toThrow(/outside the repository/)
  })

  it('refuses a full restore during a merge', async () => {
    const repo = make()
    repo.write('a.txt', 'base\n')
    repo.commitAll('init')
    repo.git('checkout', '-q', '-b', 'other')
    repo.write('a.txt', 'other\n')
    repo.commitAll('other')
    repo.git('checkout', '-q', 'main')
    repo.write('a.txt', 'main\n')
    repo.commitAll('main')
    const ctx = await contextOf(repo)
    const checkpoint = await createCheckpoint(ctx, { kind: 'manual', label: 'clean' })
    expect(() => repo.git('merge', 'other')).toThrow()

    const result = await restoreCheckpoint(ctx, { id: checkpoint.id })
    expect(result).toMatchObject({ ok: false, message: expect.stringMatching(/merge/) })
  })
})

describe('what a checkpoint must hold', () => {
  it('refuses to discard a nested repository, and leaves it alone', async () => {
    const repo = dirtyRepo()
    repo.write('vendor/lib/file.txt', 'inner\n')
    repo.git('-C', join(repo.root, 'vendor/lib'), 'init', '-q')
    const ctx = await contextOf(repo)

    await expect(
      discardChanges(ctx, { files: [{ path: 'vendor/lib/', kind: 'untracked' }] })
    ).rejects.toThrow(/could not save vendor\/lib/)
    expect(repo.read('vendor/lib/file.txt')).toBe('inner\n')
    expect(repo.read('a.txt')).toBe('a2\n')
  })

  it('saves an ignored file before a discard deletes it', async () => {
    const repo = dirtyRepo()
    const ctx = await contextOf(repo)

    const discarded = await discardChanges(ctx, {
      files: [{ path: 'ignored/cache', kind: 'untracked' }]
    })
    if (!discarded.ok) throw new Error(discarded.message)
    expect(existsSync(join(repo.root, 'ignored/cache'))).toBe(false)

    await restoreCheckpoint(ctx, { id: discarded.value.checkpoint, paths: ['ignored/cache'] })
    expect(repo.read('ignored/cache')).toBe('x\n')
  })

  it('saves a large or ignored file before a full restore writes over it', async () => {
    const repo = make()
    repo.write('a.txt', 'a\n')
    repo.commitAll('init')
    repo.write('big.bin', 'small\n')
    repo.write('secret.env', 'old\n')
    const ctx = await contextOf(repo)
    const checkpoint = await createCheckpoint(ctx, { kind: 'manual', label: 'Before' })
    repo.write('big.bin', 'x'.repeat(5000))
    repo.write('secret.env', 'new\n')
    repo.write('.gitignore', 'secret.env\n')

    const result = await restoreCheckpoint(ctx, { id: checkpoint.id }, { maxUntrackedBytes: 1000 })

    if (!result.ok) throw new Error(result.message)
    expect(repo.read('big.bin')).toBe('small\n')
    expect(repo.read('secret.env')).toBe('old\n')
    const before = result.value.checkpoint
    expect(repo.git('show', `${before}:big.bin`)).toHaveLength(5000)
    expect(repo.git('show', `${before}:secret.env`)).toBe('new\n')
  })

  it('keeps a folder that took the place of a restored path', async () => {
    const repo = dirtyRepo()
    const ctx = await contextOf(repo)
    const checkpoint = await createCheckpoint(ctx, { kind: 'manual', label: 'Before' })
    repo.write('later/inner.txt', 'inner\n')

    await restoreCheckpoint(ctx, { id: checkpoint.id, paths: ['later'] })
    expect(repo.read('later/inner.txt')).toBe('inner\n')
  })
})

describe('discard with a checkpoint', () => {
  it('undoes a discard of modified, new, staged and deleted files', async () => {
    const repo = dirtyRepo()
    repo.git('reset', '-q')
    repo.git('add', 'staged.txt')
    repo.git('rm', '-q', 'keep.txt')
    const ctx = await contextOf(repo)

    const discarded = await discardChanges(ctx, {
      files: [
        { path: 'a.txt', kind: 'modified' },
        { path: 'new.txt', kind: 'untracked' },
        { path: 'staged.txt', kind: 'added' },
        { path: 'keep.txt', kind: 'deleted' }
      ]
    })
    if (!discarded.ok) throw new Error(discarded.message)
    expect(repo.git('status', '--porcelain').trim()).toBe('')
    expect((await listCheckpoints(ctx))[0]).toMatchObject({
      id: discarded.value.checkpoint,
      kind: 'discard',
      label: 'Before discarding 4 files'
    })

    await restoreCheckpoint(ctx, {
      id: discarded.value.checkpoint,
      paths: ['a.txt', 'new.txt', 'staged.txt', 'keep.txt']
    })
    expect(repo.read('a.txt')).toBe('a2\n')
    expect(repo.read('new.txt')).toBe('new\n')
    expect(repo.read('staged.txt')).toBe('staged\n')
    expect(existsSync(join(repo.root, 'keep.txt'))).toBe(false)
  })

  it('undoes a discard of lines', async () => {
    const repo = make()
    repo.write('a.txt', 'one\ntwo\nthree\n')
    repo.commitAll('init')
    repo.write('a.txt', 'one\nTWO\nthree\nfour\n')
    const ctx = await contextOf(repo)
    const diff = await workingDiff(ctx, { file: { path: 'a.txt', kind: 'modified' } })
    if (diff.kind !== 'text') throw new Error('expected text')

    const discarded = await discardLines(ctx, {
      file: { path: 'a.txt', kind: 'modified' },
      hash: diff.hash,
      lines: [0, 1]
    })
    if (!discarded.ok || !discarded.value) throw new Error('discard failed')
    expect(repo.read('a.txt')).toBe('one\ntwo\nthree\nfour\n')

    await restoreCheckpoint(ctx, { id: discarded.value.checkpoint, paths: ['a.txt'] })
    expect(repo.read('a.txt')).toBe('one\nTWO\nthree\nfour\n')
  })

  it('does not show the checkpoint ref as a branch', async () => {
    const repo = dirtyRepo()
    const ctx = await contextOf(repo)
    await createCheckpoint(ctx, { kind: 'manual', label: 'x' })
    expect(repo.git('for-each-ref', '--format=%(refname)').trim().split('\n')).toEqual([
      'refs/heads/main',
      CHECKPOINT_REF
    ])
    expect(repo.git('branch', '-a', '--format=%(refname)').trim()).toBe('refs/heads/main')
  })
})
