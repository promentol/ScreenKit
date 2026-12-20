// `screenkit build windows`: the app as a folder and a zip for Windows x86_64.
//
//   dist-windows/<id>-<version>-x86_64/
//     <Name>.exe              the host, named for the app
//     *.dll                   SDL3, SDL3_ttf, the engine, ANGLE (libEGL, libGLESv2)
//     dom-shim.hbc | dom-shim.js
//     app.skpkg/
//     app.ico                 the app's icon, every size Windows shows
//   dist-windows/<id>-<version>-x86_64.zip
//
// The runtime has no Windows host yet (SDL3 with ANGLE on Direct3D 11, a
// WinHTTP network client; see the plan in deferred-work.md). Until it does, this
// assembles the app around a host built elsewhere -- `--host <dir>`, a build
// directory holding screenkit-host.exe and its DLLs -- and says so when there
// is none.

import { spawnSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, readdirSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'

import { windowsIcon } from './assets/generate.js'
import { CliError } from './errors.js'

export const WINDOWS_ARCHES = ['x86_64']

/** A file name Windows accepts: none of <>:"/\|?* and no trailing dot or space. */
export function windowsFileName(name) {
  const cleaned = String(name).replace(/[<>:"/\\|?*\x00-\x1f]/g, '').replace(/[. ]+$/, '').trim()
  return cleaned || 'app'
}

export function buildWindows({ root, pkgDir, config, engine, host, out = 'dist-windows', log = console.log }) {
  if (!host) {
    throw new CliError('there is no Windows host in the runtime yet, so `screenkit build windows` cannot build one. ' +
                       'Pass --host <dir>: a Windows build of screenkit-host (screenkit-host.exe and its DLLs) to ' +
                       'assemble the app around.')
  }
  const exe = join(host, 'screenkit-host.exe')
  if (!existsSync(exe)) throw new CliError(`no screenkit-host.exe in ${host}`)
  if (!existsSync(join(pkgDir, 'manifest.json'))) throw new CliError(`no package at ${pkgDir}`)

  const outDir = resolve(root, out)
  const name = `${config.appId}-${config.versionName}-x86_64`
  const dir = join(outDir, name)
  rmSync(dir, { recursive: true, force: true })
  mkdirSync(dir, { recursive: true })
  cpSync(exe, join(dir, `${windowsFileName(config.name)}.exe`))
  for (const file of readdirSync(host)) {
    if (/\.dll$/i.test(file)) cpSync(join(host, file), join(dir, file))
  }
  const prelude = engine === 'spidermonkey' ? ['dom-shim.js', 'dom-shim.stencil'] : ['dom-shim.hbc']
  for (const file of prelude) if (existsSync(join(host, file))) cpSync(join(host, file), join(dir, file))
  cpSync(pkgDir, join(dir, 'app.skpkg'), { recursive: true })
  windowsIcon(config, join(dir, 'app.ico'))

  const zip = join(outDir, `${name}.zip`)
  rmSync(zip, { force: true })
  const r = spawnSync('zip', ['-qr', zip, name], { cwd: outDir, encoding: 'utf8' })
  if (r.status !== 0) throw new CliError(`zip failed: ${r.stderr || r.error?.message}`)
  log(`[screenkit] windows: ${dir}`)
  log(`[screenkit] windows: ${zip}`)
  return { dir, zip }
}
