import { describe, expect, it } from 'vitest'
import { createCheckpoint, listCheckpoints } from '../../src/worker/checkpoints'
import { startsTurn, turnLabel } from '../../src/worker/turns'
import { contextOf, tempRepos } from './context'

const make = tempRepos()

describe('startsTurn', () => {
  it('starts a turn when an agent that waited for the person works again', () => {
    expect(startsTurn('done', 'working')).toBe(true)
    expect(startsTurn('waiting', 'working')).toBe(true)
  })

  it('starts a turn for an agent it has not seen before', () => {
    expect(startsTurn(undefined, 'working')).toBe(true)
  })

  it('keeps one turn through a permission prompt and a repeated event', () => {
    expect(startsTurn('blocked', 'working')).toBe(false)
    expect(startsTurn('working', 'working')).toBe(false)
  })

  it('never starts a turn when the agent stops', () => {
    expect(startsTurn('working', 'done')).toBe(false)
    expect(startsTurn('working', 'waiting')).toBe(false)
    expect(startsTurn('working', 'blocked')).toBe(false)
  })
})

describe('turnLabel', () => {
  it('names the agent when Orca gives a title', () => {
    expect(turnLabel('  Speed up\nthe history list ')).toBe(
      'Before the agent turn: Speed up the history list'
    )
    expect(turnLabel(undefined)).toBe('Before an agent turn')
    expect(turnLabel('   ')).toBe('Before an agent turn')
  })
})

describe('a checkpoint of an agent turn', () => {
  it('is listed with its kind, and two turns on the same tree are one checkpoint', async () => {
    const repo = make()
    repo.write('a.txt', 'one\n')
    repo.commitAll('first')
    repo.write('a.txt', 'two\n')
    const ctx = await contextOf(repo)

    const first = await createCheckpoint(ctx, { kind: 'agent', label: turnLabel('Fix a') })
    const again = await createCheckpoint(ctx, { kind: 'agent', label: turnLabel('Fix b') })
    expect(again.id).toBe(first.id)

    repo.write('a.txt', 'three\n')
    const next = await createCheckpoint(ctx, { kind: 'agent', label: turnLabel('Fix b') })
    expect(next.id).not.toBe(first.id)

    const listed = await listCheckpoints(ctx)
    expect(listed.map((item) => [item.kind, item.label])).toEqual([
      ['agent', 'Before the agent turn: Fix b'],
      ['agent', 'Before the agent turn: Fix a']
    ])
  })
})
