// screenkit dev -- the app's own dev server, and a ScreenKit window running the
// app from it. Save a file: the bundler rebuilds what changed, and the window
// shows it (Vite: a restart with only the changed modules re-sent, or HMR where
// the app accepts it). Cmd+R in the window reloads; Ctrl+C stops both.

import { spawn } from 'node:child_process'
import { resolve } from 'node:path'

import { parseArgs } from '../args.js'
import { detectBundler } from '../bundlers/detect.js'
import { adapterFor } from '../bundlers/index.js'
import { UsageError } from '../errors.js'
import { resolveHost } from '../host.js'

export const USAGE = `usage: screenkit dev [--size WxH] [--port <n>] [--no-window] [--host <path>] [--root <dir>] [--bundler <name>]

  Start the app's dev server with its ScreenKit config and open a ScreenKit
  window that runs the app from it, live.

  --size WxH       render at a fixed size, scaled to the window
  --port <n>       the dev server's port (default: the bundler's)
  --no-window      only the server: point a ScreenKit host at the URL it prints
  --host <path>    the screenkit-host to run (default: SCREENKIT_HOST, then the monorepo build)`

export async function run(args) {
  const { flags, values, positionals } = parseArgs(args, {
    values: ['--root', '--bundler', '--size', '--port', '--host'],
    flags: ['--no-window'],
  })
  if (flags.help) {
    console.log(USAGE)
    return 0
  }
  if (positionals.length) throw new UsageError(`unexpected argument "${positionals[0]}"`)
  if (values.size && !/^\d+x\d+$/.test(values.size)) throw new UsageError('--size takes WxH, such as 1280x720')
  if (values.port && !/^\d+$/.test(values.port)) throw new UsageError('--port takes a number')

  const root = resolve(values.root ?? '.')
  const host = flags['no-window'] ? null : resolveHost('macos', { host: values.host })
  const detected = detectBundler(root, { bundler: values.bundler })
  const adapter = adapterFor(detected)
  process.chdir(root)
  const server = await adapter.dev({ root, port: values.port ? Number(values.port) : undefined })
  console.log(`\n[screenkit] dev server: ${server.url}`)
  for (const url of server.network) console.log(`[screenkit] on the LAN:  ${url}   (screenkit-host --window --dev ${url})`)

  return new Promise((done) => {
    let child = null
    let stopping = false
    const stop = async (code) => {
      if (stopping) return
      stopping = true
      // The window first, then the server: a client that outlives its server
      // would report it lost on the way out.
      if (child && child.exitCode === null && child.signalCode === null) {
        const exited = new Promise((resolveExit) => child.once('exit', resolveExit))
        child.kill('SIGTERM')
        await exited
      }
      await server.close()
      done(code)
    }
    process.once('SIGINT', () => stop(0))
    process.once('SIGTERM', () => stop(0))
    if (!host) return
    const hostArgs = ['--window', ...(values.size ? ['--size', values.size] : []), '--dev', server.url]
    console.log(`[screenkit] ${host.path} ${hostArgs.join(' ')}   (host from ${host.source})\n`)
    child = spawn(host.path, hostArgs, { stdio: 'inherit' })
    // Closing the window ends the session.
    child.on('exit', (code) => stop(code ?? 0))
    child.on('error', (err) => {
      console.error(`[screenkit] could not start ${host.path}: ${err.message}`)
      stop(1)
    })
  })
}
