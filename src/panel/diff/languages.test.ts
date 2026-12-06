import { describe, expect, it } from 'vitest'
import { languageOf } from './languages'

describe('languageOf', () => {
  it('detects Dockerfiles without hijacking source files named dockerfile.*', () => {
    expect(languageOf('Dockerfile')).toBe('docker')
    expect(languageOf('ops/Dockerfile.prod')).toBe('docker')
    expect(languageOf('app.dockerfile')).toBe('docker')
    expect(languageOf('src/dockerfile.ts')).toBe('typescript')
    expect(languageOf('scripts/dockerfile.sh')).toBe('shellscript')
  })

  it('treats tsconfig and jsconfig variants as jsonc', () => {
    expect(languageOf('tsconfig.json')).toBe('jsonc')
    expect(languageOf('packages/web/tsconfig.app.json')).toBe('jsonc')
    expect(languageOf('jsconfig.base.json')).toBe('jsonc')
  })
})
