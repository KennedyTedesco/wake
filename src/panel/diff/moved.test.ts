import { describe, expect, it } from 'vitest'
import { parsePatch } from '../../shared/diff/parse'
import { findMoves } from './moved'

describe('findMoves', () => {
  it('does not overwrite an already-matched added line when two deleted blocks overlap an added run', () => {
    const patch = parsePatch(
      [
        'diff --git a/a.ts b/a.ts',
        '--- a/a.ts',
        '+++ b/a.ts',
        '@@ -1,8 +1,1 @@',
        '-const alphaLongIdentifier = computeAlphaValue(1)',
        '-const betaLongIdentifier = computeBetaValue(2)',
        '-const gammaLongIdentifier = computeGammaValue(3)',
        ' keep',
        '-const prefixLongIdentifier = computePrefixValue(0)',
        '-const alphaLongIdentifier = computeAlphaValue(1)',
        '-const betaLongIdentifier = computeBetaValue(2)',
        '-const gammaLongIdentifier = computeGammaValue(3)',
        '@@ -20,1 +11,5 @@',
        ' tail',
        '+const prefixLongIdentifier = computePrefixValue(0)',
        '+const alphaLongIdentifier = computeAlphaValue(1)',
        '+const betaLongIdentifier = computeBetaValue(2)',
        '+const gammaLongIdentifier = computeGammaValue(3)',
        ''
      ].join('\n')
    )

    const moves = findMoves(patch)
    // First deleted run (ordinals 0, 1, 2) pairs with the matching added lines (ordinals 8, 9, 10).
    expect(moves.get(0)?.otherLine).toBe(13)
    expect(moves.get(8)?.otherLine).toBe(1)
    // Second deleted run cannot claim already-paired added lines (ordinals 8, 9, 10).
    expect(moves.has(3)).toBe(false)
    expect(moves.has(4)).toBe(false)
  })
})
