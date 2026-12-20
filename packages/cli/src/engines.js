// Which JavaScript engine a build ships, per platform and CPU.
//
//   tvOS, iOS       Hermes, always. Apple allows no JIT outside its own browser
//                   engine, and Hermes is built for that: bytecode compiled on
//                   the build machine, interpreted on the device.
//   everywhere else SpiderMonkey by default: bytecode (a stencil) compiled ahead
//                   where the build can, then its JIT compiling the hot code on
//                   the device -- what games want. Hermes when asked
//                   ("engine": "hermes"), for the faster start and smaller app.
//
// SpiderMonkey is not built for every target yet. Where it is not, a build that
// only defaulted to it uses Hermes and says so; a build that asked for it by
// name stops with the reason.

import { CliError, UsageError } from './errors.js'

export const ENGINES = ['hermes', 'spidermonkey']
export const NO_JIT_PLATFORMS = new Set(['tvos', 'ios'])

/**
 * Where a SpiderMonkey build exists, platform -> the CPUs it covers. Linux's is
 * Debian's libmozjs (tools/spidermonkey/fetch.sh).
 */
export const SPIDERMONKEY_AVAILABLE = {
  linux: ['arm64'],
}

export function spidermonkeyAvailable(platform, arch) {
  return (SPIDERMONKEY_AVAILABLE[platform] || []).includes(arch)
}

/**
 * The engine for one platform and CPU: { engine, jit, requested, note }.
 * `setting` is what the app or command line asked for (null for the default).
 */
export function resolveEngine(platform, arch, setting = null) {
  if (setting != null && !ENGINES.includes(setting)) {
    throw new UsageError(`engine "${setting}": one of ${ENGINES.join(', ')}`)
  }
  if (NO_JIT_PLATFORMS.has(platform)) {
    if (setting === 'spidermonkey') {
      throw new UsageError(`${platform} allows no JIT, so it runs Hermes only (bytecode compiled ahead of time); ` +
                           'drop "engine": "spidermonkey" for it')
    }
    return { engine: 'hermes', jit: false, requested: setting, note: null }
  }
  const wanted = setting || 'spidermonkey'
  if (wanted === 'hermes') return { engine: 'hermes', jit: false, requested: setting, note: null }
  if (spidermonkeyAvailable(platform, arch)) {
    return { engine: 'spidermonkey', jit: true, requested: setting, note: null }
  }
  const where = `${platform}${arch ? ` (${arch})` : ''}`
  if (setting === 'spidermonkey') {
    throw new CliError(`SpiderMonkey is not built for ${where} yet: build with "engine": "hermes" for it, ` +
                       `or for a target it covers (${describeAvailable()})`)
  }
  return {
    engine: 'hermes', jit: false, requested: null,
    note: `SpiderMonkey is not built for ${where} yet; using Hermes (bytecode ahead of time, no JIT)`,
  }
}

function describeAvailable() {
  return Object.entries(SPIDERMONKEY_AVAILABLE).map(([p, arches]) => `${p} ${arches.join(', ')}`).join('; ')
}

export function describeEngine({ engine, jit }) {
  return engine === 'spidermonkey' ? 'SpiderMonkey (stencil ahead of time, then JIT)'
                                   : `Hermes (bytecode ahead of time${jit ? ', JIT' : ', no JIT'})`
}
