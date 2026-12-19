// screenkit bundle [dist] [--out <package>] [--spidermonkey[=source|lazy|eager]]

import { UsageError } from '../errors.js'
import { DEFAULT_DIST, DEFAULT_OUT, SPIDERMONKEY_MODES, bundle } from '../bundle.js'

export const USAGE = `usage: screenkit bundle [dist] [--out <package>] [--spidermonkey[=<mode>]]

  Turn a finished ScreenKit build into a .skpkg package directory.
  (\`screenkit build\` runs the bundler and this in one step.)

  dist                  the build output (default: ${DEFAULT_DIST})
  --out <dir>           where to write the package (default: ${DEFAULT_OUT})
  --spidermonkey[=m]    also carry what a SpiderMonkey host runs: source (app.js), lazy
                        (+ app.stencil, the default) or eager (+ app.stencil with every
                        function compiled). The stencil is compiled in Docker.
                        SCREENKIT_SPIDERMONKEY=<mode> does the same from an npm script.`

/** Parses bundle's own arguments; kept apart from the shared parser for its bare --spidermonkey. */
export function parseBundleArgs(args, env = process.env) {
  let dist
  let out
  let spidermonkey = env.SCREENKIT_SPIDERMONKEY || ''
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]
    if (arg === '--help' || arg === '-h') {
      return { help: true }
    } else if (arg === '--out') {
      out = args[++i]
      if (!out) throw new UsageError('--out needs a path')
    } else if (arg.startsWith('--out=')) {
      out = arg.slice('--out='.length)
      if (!out) throw new UsageError('--out needs a path')
    } else if (arg === '--spidermonkey') {
      spidermonkey = 'lazy'
    } else if (arg.startsWith('--spidermonkey=')) {
      spidermonkey = arg.slice('--spidermonkey='.length)
      if (!SPIDERMONKEY_MODES.includes(spidermonkey)) {
        throw new UsageError(`--spidermonkey takes ${SPIDERMONKEY_MODES.join(', ')}`)
      }
    } else if (arg.startsWith('-')) {
      throw new UsageError(`unknown option "${arg}"`)
    } else if (dist === undefined) {
      dist = arg
    } else {
      throw new UsageError(`unexpected argument "${arg}"`)
    }
  }
  return { dist, out, spidermonkey }
}

export async function run(args) {
  const parsed = parseBundleArgs(args)
  if (parsed.help) {
    console.log(USAGE)
    return 0
  }
  bundle({ ...parsed, log: (line) => console.log(line) })
  return 0
}
