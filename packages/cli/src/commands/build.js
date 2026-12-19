// screenkit build -- the project's own bundler with its ScreenKit config, then
// `screenkit bundle`: source -> dist-screenkit/ -> app.skpkg/.

import { resolve } from 'node:path'

import { parseArgs } from '../args.js'
import { DEFAULT_OUT, bundle } from '../bundle.js'
import { detectBundler } from '../bundlers/detect.js'
import { adapterFor } from '../bundlers/index.js'
import { CliError, UsageError } from '../errors.js'

export const USAGE = `usage: screenkit build [--root <dir>] [--bundler <name>] [--mode <mode>] [--out <package>]

  Build the app with the bundler it already uses and its ScreenKit config
  (written by \`screenkit init\`), then pack the output into a .skpkg.

  --root <dir>        the app (default: the current directory)
  --bundler <name>    vite, webpack or esbuild, when the project has more than one
  --mode <mode>       the bundler's mode (default: production)
  --out <dir>         where to write the package (default: ${DEFAULT_OUT})`

export const OPTIONS = { values: ['--root', '--bundler', '--mode', '--out'] }

/** Shared by build and run: returns the package directory. */
export async function buildPackage({ root, bundler, mode = 'production', out = DEFAULT_OUT }) {
  const detected = detectBundler(root, { bundler })
  const adapter = adapterFor(detected)
  console.log(`[screenkit] building with ${detected.name} (${detected.evidence})`)
  // Plugins that resolve from "the app" fall back to the working directory.
  process.chdir(root)
  const dist = await adapter.build({ root, mode })
  const result = bundle({ dist, out: resolve(root, out), cwd: root, log: (line) => console.log(line) })
  return result.out
}

export async function run(args) {
  const { flags, values, positionals } = parseArgs(args, OPTIONS)
  if (flags.help) {
    console.log(USAGE)
    return 0
  }
  if (positionals.length) throw new UsageError(`unexpected argument "${positionals[0]}"`)
  await buildPackage({ root: resolve(values.root ?? '.'), bundler: values.bundler, mode: values.mode, out: values.out })
  return 0
}
