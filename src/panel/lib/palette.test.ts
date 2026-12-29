import { describe, expect, it } from 'vitest'
import { matchScore, rank } from './palette'

describe('matchScore', () => {
  it('prefers a prefix, then the start of a word, then the inside of a word', () => {
    expect(matchScore('Push', 'pu')).toBe(0)
    expect(matchScore('Force push', 'pu')).toBe(1)
    expect(matchScore('src/panel/App.tsx', 'app')).toBe(1)
    expect(matchScore('Republish', 'pu')).toBe(2)
  })

  it('matches letters in order, and counts the gaps', () => {
    expect(matchScore('Switch branch', 'swb')).toBe(4)
    expect(matchScore('Stash all changes', 'sac')).toBe(5)
    expect(matchScore('Push', 'pull')).toBeNull()
  })

  it('takes an empty query as a match', () => {
    expect(matchScore('Fetch', '  ')).toBe(0)
  })
})

describe('rank', () => {
  const titles = ['Pull', 'Push', 'Publish branch', 'Force push', 'Open the pull request']

  it('puts the best match first and keeps the order of equal ones', () => {
    expect(rank(titles, 'pu', (title) => title)).toEqual([
      'Pull',
      'Push',
      'Publish branch',
      'Force push',
      'Open the pull request'
    ])
    expect(rank(titles, 'push', (title) => title)).toEqual(['Push', 'Force push', 'Publish branch'])
  })

  it('returns every item for an empty query', () => {
    expect(rank(titles, '', (title) => title)).toEqual(titles)
  })

  it('matches a second text only as one piece, after the main text', () => {
    const files = [
      { name: 'Avatar.tsx', path: 'src/panel/ui/Avatar.tsx' },
      { name: 'panel.css', path: 'src/styles/panel.css' }
    ]
    const names = (query: string) =>
      rank(
        files,
        query,
        (file) => file.name,
        (file) => file.path
      ).map((file) => file.name)
    expect(names('pu')).toEqual([])
    expect(names('panel')).toEqual(['panel.css', 'Avatar.tsx'])
    expect(names('panel/ui')).toEqual(['Avatar.tsx'])
  })
})
