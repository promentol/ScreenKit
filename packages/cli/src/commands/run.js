// screenkit run macos -- build, pack, and run the package in a ScreenKit window:
// the release path, exactly what a device runs.
// screenkit run tvos|ios -- Expo's `npx expo run:ios`: build the package,
// bring the Xcode project up to date (screenkit prebuild), build it for a
// simulator or a device, install, launch, and stream the app's log.

import { spawn, spawnSync } from 'node:child_process'
import { resolve } from 'node:path'

import { parseArgs } from '../args.js'
import { DEFAULT_OUT } from '../bundle.js'
import { CliError, UsageError } from '../errors.js'
import { PLATFORMS, resolveHost } from '../host.js'
import { appConfig } from '../config.js'
import {
  XCODE_PLATFORMS, buildApp, formatDestinations, listDestinations, pickDestination, platformInfo, prebuild,
  run as exec,
} from '../xcode.js'
import { buildPackage } from './build.js'

export const USAGE = `usage: screenkit run macos [--size WxH] [--no-build] [--host <path>] [build options]
       screenkit run tvos|ios [--device <name|id>] [--list] [--configuration Debug|Release] [--team <id>] [build options]

  Build the app, pack it, and run app.skpkg.

  macos: in a ScreenKit window
  --size WxH          render at a fixed size, scaled to the window (default: the window's)
  --host <path>       the screenkit-host to run (default: SCREENKIT_HOST, then the monorepo build)

  tvos, ios: in a simulator or on a device, through the app's Xcode project
  (screenkit prebuild); Ctrl+C stops following the log
  --device <name|id>  the simulator or device, by name (a prefix will do) or id
                      (default: a booted simulator, else the newest one)
  --list              list the simulators and devices, and stop
  --configuration <c> Debug (the default) or Release
  --team <id>         the Apple developer team that signs it for a device
                      (default: screenkit.<platform>.teamId)

  every platform
  --no-build          use the existing package without rebuilding it
  --root, --bundler, --mode, --out   as for \`screenkit build\``

// screenkit-host's exit status when the app's entry module threw or rejected.
const ENTRY_FAILED = 65

export async function run(args) {
  const { flags, values, positionals } = parseArgs(args, {
    values: ['--root', '--bundler', '--mode', '--out', '--size', '--host', '--device', '--configuration', '--team'],
    flags: ['--no-build', '--list'],
  })
  if (flags.help) {
    console.log(USAGE)
    return 0
  }
  const [platform, extra] = positionals
  const platforms = [...PLATFORMS, ...XCODE_PLATFORMS]
  if (!platform) throw new UsageError(`which platform? screenkit run ${platforms.join('|')}`)
  if (extra) throw new UsageError(`unexpected argument "${extra}"`)
  if (XCODE_PLATFORMS.includes(platform)) return runXcode(platform, values, flags)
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

async function runXcode(platform, values, flags) {
  const info = platformInfo(platform)
  const configuration = values.configuration ?? 'Debug'
  if (!['Debug', 'Release'].includes(configuration)) throw new UsageError('--configuration: Debug or Release')
  const destinations = listDestinations(platform)
  if (flags.list) {
    console.log(formatDestinations(platform, destinations))
    return 0
  }
  const target = pickDestination(destinations, values.device)
  if (!target) {
    throw new CliError(values.device
      ? `no ${info.system} simulator or device "${values.device}" (screenkit run ${platform} --list)`
      : `no ${info.system} simulator: add one in Xcode (Window > Devices and Simulators)`)
  }
  const device = target.kind === 'device'
  const root = resolve(values.root ?? '.')
  const config = appConfig(root, platform)
  const team = values.team ?? config.platformConfig.teamId
  if (device && !team) {
    throw new UsageError(`${target.name} is a device: it needs a signing team, --team <id> or ` +
                         `screenkit.${platform}.teamId (the Team ID at developer.apple.com/account)`)
  }
  if (!flags['no-build']) await buildPackage({ root, bundler: values.bundler, mode: values.mode, out: values.out })
  const paths = prebuild({ root, platform, config, out: values.out, team })
  const app = buildApp({ platform, paths, configuration, destination: target, device, team })

  if (device) {
    const id = target.coreDeviceId ?? target.id
    console.log(`[screenkit] installing on ${target.name}`)
    exec('xcrun', ['devicectl', 'device', 'install', 'app', '--device', id, app], `installing on ${target.name}`)
    exec('xcrun', ['devicectl', 'device', 'process', 'launch', '--terminate-existing', '--device', id, config.appId],
         `launching on ${target.name}`)
    console.log(`[screenkit] running on ${target.name}; its log is in Console.app (subsystem dev.screenkit)`)
    return 0
  }

  if (target.state !== 'Booted') {
    console.log(`[screenkit] booting ${target.name}`)
    spawnSync('xcrun', ['simctl', 'boot', target.id], { stdio: 'ignore' })
  }
  spawnSync('open', ['-a', 'Simulator', '--args', '-CurrentDeviceUDID', target.id], { stdio: 'ignore' })
  exec('xcrun', ['simctl', 'install', target.id, app], `installing on ${target.name}`)
  exec('xcrun', ['simctl', 'launch', '--terminate-running-process', target.id, config.appId],
       `launching on ${target.name}`, { quiet: true })
  console.log(`[screenkit] running on ${target.name} -- the app's log follows (Ctrl+C stops following it)`)
  return new Promise((done) => {
    const log = spawn('xcrun', ['simctl', 'spawn', target.id, 'log', 'stream', '--style', 'compact', '--level', 'info',
                                '--predicate', 'subsystem == "dev.screenkit"'], { stdio: 'inherit' })
    const stop = () => log.kill('SIGINT')
    process.on('SIGINT', stop)
    log.on('exit', () => {
      process.off('SIGINT', stop)
      done(0)
    })
    log.on('error', () => done(0))
  })
}
