// Finds the person's own CLIs (coding agents, gh) the way their terminal would.
import { spawn } from 'node:child_process'
import { access, constants, stat } from 'node:fs/promises'
import { basename, delimiter, join } from 'node:path'

let searchPath: Promise<string> | null = null

/** PATH as the person's login shell sets it: Orca started from the Dock gives workers only a
 *  minimal PATH, while CLIs live in places such as ~/.local/bin or /opt/homebrew/bin. */
export function loginPath(): Promise<string> {
  if (!searchPath) {
    searchPath = readLoginPath().then(({ path, cacheable }) => {
      if (!cacheable) searchPath = null
      return path
    })
  }
  return searchPath
}

function extraPaths(): string[] {
  const home = process.env.HOME ?? ''
  return [home ? join(home, '.local/bin') : '', '/opt/homebrew/bin', '/usr/local/bin'].filter(
    Boolean
  )
}

function readLoginPath(): Promise<{ path: string; cacheable: boolean }> {
  const fallback = [process.env.PATH ?? '', ...extraPaths()].filter(Boolean).join(delimiter)
  if (process.platform === 'win32')
    return Promise.resolve({ path: process.env.PATH ?? '', cacheable: true })
  const { promise, resolve } = Promise.withResolvers<{ path: string; cacheable: boolean }>()
  const shell = process.env.SHELL || '/bin/zsh'
  const isFish = basename(shell) === 'fish'
  // Fish prints list variables space-separated; join explicitly with `:`.
  const command = isFish
    ? 'printf "\\n__PATH__%s" (string join : $PATH)'
    : 'printf "\\n__PATH__%s" "$PATH"'
  // The marker skips whatever the profile prints before the PATH.
  const child = spawn(shell, ['-lc', command], {
    stdio: ['ignore', 'pipe', 'ignore']
  })
  let out = ''
  let timedOut = false
  let settled = false
  const finish = (result: { path: string; cacheable: boolean }) => {
    if (settled) return
    settled = true
    clearTimeout(timer)
    resolve(result)
  }
  const timer = setTimeout(() => {
    timedOut = true
    child.kill()
  }, 5000)
  child.stdout.on('data', (chunk) => {
    out += chunk
  })
  child.on('error', () => finish({ path: fallback, cacheable: false }))
  child.on('close', (code) => {
    const found = out.includes('__PATH__') ? out.split('__PATH__').at(-1)?.trim() : ''
    const ok = !timedOut && code === 0 && Boolean(found)
    finish({
      path: [found || process.env.PATH || '', ...extraPaths()].filter(Boolean).join(delimiter),
      cacheable: ok
    })
  })
  return promise
}

async function isExecutableFile(candidate: string): Promise<boolean> {
  try {
    const info = await stat(candidate)
    if (!info.isFile()) return false
    if (process.platform !== 'win32') await access(candidate, constants.X_OK)
    return true
  } catch {
    return false
  }
}

export async function findBinary(bin: string, path: string): Promise<string | null> {
  const extensions =
    process.platform === 'win32'
      ? ['', ...(process.env.PATHEXT ?? '.EXE;.CMD;.BAT;.COM').split(';').filter(Boolean)]
      : ['']
  for (const dir of path.split(delimiter)) {
    if (!dir) continue
    for (const ext of extensions) {
      const candidate = join(dir, `${bin}${ext}`)
      if (await isExecutableFile(candidate)) return candidate
    }
  }
  return null
}
