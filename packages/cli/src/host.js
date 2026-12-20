// Which screenkit-host to run, for `screenkit run` and `screenkit dev`.
//
// In order:
//   1. --host <path>, or SCREENKIT_HOST
//   2. inside this monorepo, the host CMake built: runtime/build/macos/screenkit-host
// A downloaded, checksum-pinned host for apps outside the monorepo is the next
// rung (~/.screenkit/hosts/<runtimeVersion>/<platform>/); until it exists, the
// error says how to point at a host.

import { accessSync, constants, existsSync } from 'node:fs'
import { join, resolve } from 'node:path'

import { CliError } from './errors.js'
import { REPO_ROOT } from './hermesc.js'

export const PLATFORMS = Object.freeze(['macos'])

/**
 * @param {string} platform
 * @param {{ host?: string, env?: NodeJS.ProcessEnv, repoRoot?: string }} [options]
 * @returns {{ path: string, source: string }}
 */
export function resolveHost(platform, { host, env = process.env, repoRoot = REPO_ROOT } = {}) {
  if (!PLATFORMS.includes(platform)) {
    throw new CliError(`no ScreenKit host for "${platform}" yet -- available: ${PLATFORMS.join(', ')}`)
  }
  const explicit = host ?? env.SCREENKIT_HOST
  if (explicit) {
    const path = resolve(explicit)
    requireExecutable(path, host ? '--host' : 'SCREENKIT_HOST')
    return { path, source: host ? '--host' : 'SCREENKIT_HOST' }
  }
  const built = join(repoRoot, 'runtime', 'build', 'macos', 'screenkit-host')
  if (existsSync(built)) {
    requireExecutable(built, 'the monorepo build')
    return { path: built, source: 'runtime/build/macos' }
  }
  throw new CliError(
    'no screenkit-host found. Point at one with --host <path> or SCREENKIT_HOST, ' +
      'or build it in the ScreenKit repo: cmake --preset macos && cmake --build runtime/build/macos',
  )
}

function requireExecutable(path, from) {
  try {
    accessSync(path, constants.X_OK)
  } catch {
    throw new CliError(`${from} names ${path}, which is not an executable screenkit-host`)
  }
}
