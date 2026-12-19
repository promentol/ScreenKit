// screenkit run macos -- build, pack, and run the package in a ScreenKit window:
// the release path, exactly what a device runs.

import { spawn } from 'node:child_process'
import { resolve } from 'node:path'

import { parseArgs } from '../args.js'
import { DEFAULT_OUT } from '../bundle.js'
import { CliError, UsageError } from '../errors.js'
import { PLATFORMS, resolveHost } from '../host.js'
import { buildPackage } from './build.js'

export const USAGE = `usage: screenkit run <platform> [--size WxH] [--no-build] [--host <path>] [build options]

  Build the app, pack it, and run app.skpkg in a ScreenKit host.

  platform            ${PLATFORMS.join(', ')}
  --size WxH          render at a fixed size, scaled to the window (default: the window's)
  --no-build          run the existing package without rebuilding
  --host <path>       the screenkit-host to run (default: SCREENKIT_HOST, then the monorepo build)
  --root, --bundler, --mode, --out   as for \`screenkit build\``

// screenkit-host's exit status when the app's entry module threw or rejected.
const ENTRY_FAILED = 65

export async function run(args) {
  const { flags, values, positionals } = parseArgs(args, {
    values: ['--root', '--bundler', '--mode', '--out', '--size', '--host'],
    flags: ['--no-build'],
  })
  if (flags.help) {
    console.log(USAGE)
    return 0
  }
  const [platform, extra] = positionals
  if (!platform) throw new UsageError(`which platform? screenkit run ${PLATFORMS.join('|')}`)
  if (extra) throw new UsageError(`unexpected argument "${extra}"`)
  if (values.size && !/^\d+x\d+$/.test(values.size)) throw new UsageError('--size takes WxH, such as 1280x720')

  // Resolve the host first: no point building for a host that is not there.
  const host = resolveHost(platform, { host: values.host })
  const root = resolve(values.root ?? '.')
  const pkg = flags['no-build']
    ? resolve(root, values.out ?? DEFAULT_OUT)
    : await buildPackage({ root, bundler: values.bundler, mode: values.mode, out: values.out })

  const hostArgs = ['--window', ...(values.size ? ['--size', values.size] : []), pkg]
  console.log(`[screenkit] ${host.path} ${hostArgs.join(' ')}   (host from ${host.source})`)
  return new Promise((done) => {
    const child = spawn(host.path, hostArgs, { stdio: 'inherit' })
    const forward = (signal) => child.kill(signal)
    process.on('SIGINT', forward)
    process.on('SIGTERM', forward)
    child.on('exit', (code, signal) => {
      process.off('SIGINT', forward)
      process.off('SIGTERM', forward)
      if (code === ENTRY_FAILED) {
        console.error('[screenkit] the app failed to start: its entry module threw or rejected (see the log above)')
      } else if (code && code !== 0) {
        console.error(`[screenkit] screenkit-host exited with status ${code}`)
      }
      done(signal ? 0 : code ?? 0)
    })
    child.on('error', (err) => {
      console.error(`[screenkit] could not start ${host.path}: ${err.message}`)
      done(1)
    })
  })
}
