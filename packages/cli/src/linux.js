// `screenkit build linux`: the app for Linux, per CPU -- x86_64 (desktops, Steam
// Deck), arm64 (Raspberry Pi 4/5, most handhelds), armhf (32-bit ARM) -- in the
// formats people install Linux games in:
//
//   desktop     a folder and .tar.gz: the launcher, a menu entry and icons, and
//               install.sh, which installs it for the user (~/.local)
//   batocera    a zip of ports/ for /userdata/roms: the script Batocera lists
//               under Ports, its .keys (Hotkey + Start quits) and an image
//   portmaster  a PortMaster port: <Name>.sh and <slug>/ with port.json and
//               gameinfo.xml, every CPU asked for in one zip, picked at launch
//               by PortMaster's $DEVICE_ARCH
//   flatpak     a Flatpak manifest over the built files, and the .flatpak
//               bundle itself where flatpak-builder is installed
//
// The host is built in Docker (tools/linux/build.sh) and carries its own SDL3,
// SDL3_ttf, engine and every library a target may lack; the GPU driver, the
// display and the sound server are always the device's own. <video> is off by
// default -- it needs libvlc and Wayland, which handhelds and Flatpak's runtime
// do not have, so the host links neither and `<video>` reports no player. An app
// that plays video turns it on ("linux": { "video": true }) for the formats
// whose systems can have it: Batocera, and the desktop where libvlc is installed.

import { spawnSync } from 'node:child_process'
import {
  chmodSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync,
} from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'

import { linuxIcons, loadSources, splashImage } from './assets/generate.js'
import { contain, encodePng } from './assets/png.js'
import { readPackageJson } from './config.js'
import { CliError, UsageError } from './errors.js'
import { REPO_ROOT } from './hermesc.js'

export const LINUX_ARCHES = ['x86_64', 'arm64', 'armhf']
export const LINUX_FORMATS = ['desktop', 'batocera', 'portmaster', 'flatpak']
/** PortMaster's and Flatpak's names for the CPUs. */
export const PORTMASTER_ARCH = { x86_64: 'x86_64', arm64: 'aarch64', armhf: 'armhf' }
export const FLATPAK_ARCH = { x86_64: 'x86_64', arm64: 'aarch64' }
export const FLATPAK_RUNTIME = '24.08'

export function parseFormats(value) {
  if (!value || (Array.isArray(value) && !value.length)) return ['desktop']
  const list = Array.isArray(value) ? value : String(value).split(',')
  const formats = [...new Set(list.map((f) => String(f).trim()).filter(Boolean))]
  for (const format of formats) {
    if (!LINUX_FORMATS.includes(format)) throw new UsageError(`--format ${format}: one of ${LINUX_FORMATS.join(', ')}`)
  }
  return formats
}

/** A folder and file name every firmware takes: lower case, letters, digits and dashes. */
export function slugOf(name) {
  return String(name).toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'app'
}

/** A script name: the app's name without the characters a shell or a FAT card trips on. */
export function scriptName(name) {
  return String(name).replace(/[\\/:*?"<>|$`'\x00-\x1f]/g, '').trim() || 'App'
}

/**
 * Whether a format's host is built with <video> (libvlc, Wayland): never by
 * default; with "linux": { "video": true }, for Batocera and the desktop, which
 * can have libvlc. A handheld firmware and the Flatpak runtime cannot.
 */
export function wantsVideo(format, config) {
  const video = !!(config.platformConfig && config.platformConfig.video)
  return video && (format === 'batocera' || format === 'desktop')
}

// ---- the host -------------------------------------------------------------------

function prebuiltsDir(env = process.env) {
  return env.SCREENKIT_PREBUILTS || join(homedir(), '.screenkit/prebuilts')
}

/** The engine's shared libraries for one CPU: { dir, files }. */
export function engineLibraries(engine, arch, { prebuilts = prebuiltsDir(), repoRoot = REPO_ROOT } = {}) {
  if (engine === 'spidermonkey') {
    return { dir: join(repoRoot, 'tools/spidermonkey/dist', `linux-${arch}`, 'lib'), files: ['libmozjs-128.so.0'] }
  }
  const manifest = JSON.parse(readFileSync(join(repoRoot, 'tools/prebuilts/manifest.json'), 'utf8'))
  const dir = join(prebuilts, 'hermes', manifest.hermes.version, `linux-${arch}`, 'lib')
  return { dir, files: existsSync(dir) ? readdirSync(dir).filter((f) => /\.so(\.|$)/.test(f)) : [] }
}

function copyLibraries(dir, files, into, what) {
  if (!files.length) throw new CliError(`no ${what} libraries in ${dir}`)
  for (const file of files) {
    const from = join(dir, file)
    if (!existsSync(from)) throw new CliError(`${what}: ${from} is missing`)
    cpSync(from, join(into, file), { verbatimSymlinks: true })
  }
}

/** Build the host for one CPU in Docker; returns its build directory. */
function dockerHost(arch, engine, video, log) {
  const script = join(REPO_ROOT, 'tools/linux/build.sh')
  if (!existsSync(script)) throw new CliError(`no ${script}: this installation does not include the runtime`)
  log(`[screenkit] linux ${arch}: building the host in Docker (${engine}, ${video ? 'with' : 'without'} <video>)`)
  const r = spawnSync('sh', [script, arch, engine, video ? 'video' : 'novideo'],
                      { stdio: ['ignore', 'pipe', 'inherit'], encoding: 'utf8' })
  if (r.status !== 0) throw new CliError(`the ${arch} host did not build (tools/linux/build.sh, status ${r.status})`)
  const lines = r.stdout.trim().split('\n')
  return lines[lines.length - 1]
}

/**
 * The app's files for one CPU: bin/ (the host, the prelude, VLC's plugin with
 * video), lib/ (SDL, the engine, the bundled libraries) and app.skpkg/. The
 * host's rpath is $ORIGIN/../lib, so bin/ and lib/ stay siblings.
 */
export function stageApp(dir, { build, engine, arch, pkgDir }) {
  rmSync(dir, { recursive: true, force: true })
  mkdirSync(join(dir, 'bin'), { recursive: true })
  mkdirSync(join(dir, 'lib'), { recursive: true })
  cpSync(join(build, 'screenkit-host'), join(dir, 'bin/screenkit-host'))
  chmodSync(join(dir, 'bin/screenkit-host'), 0o755)
  const preludes = engine === 'spidermonkey' ? ['dom-shim.js', 'dom-shim.stencil'] : ['dom-shim.hbc']
  for (const file of preludes) if (existsSync(join(build, file))) cpSync(join(build, file), join(dir, 'bin', file))
  if (existsSync(join(build, 'vlc-plugins'))) cpSync(join(build, 'vlc-plugins'), join(dir, 'bin/vlc-plugins'), { recursive: true })
  const sdl = join(build, 'sdl/lib')
  copyLibraries(sdl, existsSync(sdl) ? readdirSync(sdl).filter((f) => /^libSDL3(_ttf)?\.so/.test(f)) : [], join(dir, 'lib'), 'SDL3')
  const deps = join(build, 'deps')
  if (existsSync(deps)) copyLibraries(deps, readdirSync(deps), join(dir, 'lib'), 'bundled')
  const libs = engineLibraries(engine, arch)
  copyLibraries(libs.dir, libs.files, join(dir, 'lib'), engine)
  cpSync(pkgDir, join(dir, 'app.skpkg'), { recursive: true })
  return dir
}

function run(command, args, what, options = {}) {
  const r = spawnSync(command, args, { encoding: 'utf8', ...options })
  if (r.error) throw new CliError(`${what}: ${r.error.message}`)
  if (r.status !== 0) throw new CliError(`${what} failed (status ${r.status}): ${(r.stderr || r.stdout || '').slice(-2000)}`)
}

function zip(cwd, archive, entries) {
  rmSync(archive, { force: true })
  run('zip', ['-qry', archive, ...entries], `zip ${archive}`, { cwd })
}

function write(file, text, mode) {
  mkdirSync(resolve(file, '..'), { recursive: true })
  writeFileSync(file, text)
  if (mode) chmodSync(file, mode)
}

function xml(text) {
  return String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

// ---- desktop --------------------------------------------------------------------

/** The launcher at the top of an app folder; follows a symlink, so ~/.local/bin works. */
export function linuxLauncher(config, { fullscreen = true } = {}) {
  return [
    '#!/bin/sh',
    `# ${config.name} ${config.versionName}: runs the app's package on the ScreenKit host beside it.`,
    '# Generated by `screenkit build linux`. Arguments pass through to the host:',
    '# --window and --size WxH, for instance.',
    'HERE=$(cd "$(dirname "$(readlink -f "$0")")" && pwd)',
    `exec "$HERE/bin/screenkit-host" ${fullscreen ? '--fullscreen' : '--window'} "$@" "$HERE/app.skpkg"`,
    '',
  ].join('\n')
}

export function desktopInstaller(config) {
  const id = config.appId
  return `#!/bin/sh
# Install ${config.name} for this user: the app in ~/.local/share/${id}, the
# command ${id} in ~/.local/bin, and its menu entry and icons.
# Generated by \`screenkit build linux\`. Run it again to update; remove with --uninstall.
set -e
HERE=$(cd "$(dirname "$0")" && pwd)
DATA="\${XDG_DATA_HOME:-$HOME/.local/share}"
DEST="$DATA/${id}"
if [ "$1" = "--uninstall" ]; then
  rm -rf "$DEST" "$HOME/.local/bin/${id}" "$DATA/applications/${id}.desktop"
  rm -f "$DATA"/icons/hicolor/*/apps/${id}.png
  echo "${config.name} removed"
  exit 0
fi
rm -rf "$DEST"
mkdir -p "$DEST" "$HOME/.local/bin" "$DATA/applications"
cp -R "$HERE/." "$DEST/"
ln -sf "$DEST/${id}" "$HOME/.local/bin/${id}"
sed "s|^Exec=.*|Exec=$DEST/${id}|" "$DEST/share/applications/${id}.desktop" > "$DATA/applications/${id}.desktop"
for size in "$DEST"/share/icons/hicolor/*; do
  mkdir -p "$DATA/icons/hicolor/$(basename "$size")/apps"
  cp "$size/apps/${id}.png" "$DATA/icons/hicolor/$(basename "$size")/apps/"
done
command -v update-desktop-database >/dev/null 2>&1 && update-desktop-database "$DATA/applications" || true
echo "${config.name} installed: run ${id}, or find it in your applications menu"
`
}

function desktopFormat({ outDir, staged, arch, config, fullscreen }) {
  const name = `${config.appId}-${config.versionName}-${arch}`
  const dir = join(outDir, name)
  rmSync(dir, { recursive: true, force: true })
  cpSync(staged, dir, { recursive: true, verbatimSymlinks: true })
  linuxIcons(config, dir, { exec: config.appId })
  write(join(dir, config.appId), linuxLauncher(config, { fullscreen }), 0o755)
  write(join(dir, 'install.sh'), desktopInstaller(config), 0o755)
  const tarball = join(outDir, `${name}.tar.gz`)
  run('tar', ['-czf', tarball, '-C', outDir, name], `tar ${tarball}`)
  return [dir, tarball]
}

// ---- Batocera ---------------------------------------------------------------------

export function batoceraScript(config, slug) {
  return `#!/bin/bash
# ${config.name}: a ScreenKit app, fullscreen. Hotkey + Start quits (${scriptName(config.name)}.sh.keys).
# Generated by \`screenkit build linux --format batocera\`; the log is ${slug}/log.txt.
DIR="$(cd "$(dirname "$0")" && pwd)/${slug}"
export XDG_DATA_HOME="$DIR/data"
exec "$DIR/bin/screenkit-host" --fullscreen "$DIR/app.skpkg" > "$DIR/log.txt" 2>&1
`
}

/** evmapy's pad mapping: Hotkey + Start ends the app, as it ends every Batocera port. */
export function batoceraKeys(slug) {
  return JSON.stringify({
    actions_player1: [
      { trigger: ['hotkey', 'start'], type: 'exec', target: `pkill -f '${slug}/bin/screenkit-host'` },
    ],
  }, null, 2) + '\n'
}

function batoceraFormat({ outDir, staging, staged, arch, config, slug, sources, description }) {
  const root = join(staging, `batocera-${arch}`)
  rmSync(root, { recursive: true, force: true })
  const ports = join(root, 'ports')
  cpSync(staged, join(ports, slug), { recursive: true, verbatimSymlinks: true })
  const script = `${scriptName(config.name)}.sh`
  write(join(ports, script), batoceraScript(config, slug), 0o755)
  write(join(ports, `${script}.keys`), batoceraKeys(slug))
  write(join(ports, 'images', `${slug}.png`), encodePng(contain(sources.icon, 512, 512)))
  // The entry to add to ports/gamelist.xml: Batocera rereads it on "Update gamelists".
  write(join(ports, slug, 'gamelist-entry.xml'),
        `<game>\n  <path>./${xml(script)}</path>\n  <name>${xml(config.name)}</name>\n` +
        `  <desc>${xml(description)}</desc>\n  <image>./images/${slug}.png</image>\n</game>\n`)
  const archive = join(outDir, `${config.appId}-${config.versionName}-batocera-${arch}.zip`)
  zip(root, archive, ['ports'])
  return [archive]
}

// ---- PortMaster -------------------------------------------------------------------

/** The port's launcher: PortMaster's control.txt, gptokeyb for the quit combo, the host for this CPU. */
export function portmasterScript(config, slug) {
  return `#!/bin/bash
# ${config.name}: a ScreenKit app (https://github.com/promentol/ScreenKit).
# Generated by \`screenkit build linux --format portmaster\`.

XDG_DATA_HOME=\${XDG_DATA_HOME:-$HOME/.local/share}

if [ -d "/opt/system/Tools/PortMaster/" ]; then
  controlfolder="/opt/system/Tools/PortMaster"
elif [ -d "/opt/tools/PortMaster/" ]; then
  controlfolder="/opt/tools/PortMaster"
elif [ -d "$XDG_DATA_HOME/PortMaster/" ]; then
  controlfolder="$XDG_DATA_HOME/PortMaster"
else
  controlfolder="/roms/ports/PortMaster"
fi

source $controlfolder/control.txt
[ -f "\${controlfolder}/mod_\${CFW_NAME}.txt" ] && source "\${controlfolder}/mod_\${CFW_NAME}.txt"
get_controls

GAMEDIR="/$directory/ports/${slug}"
cd "$GAMEDIR"
> "$GAMEDIR/log.txt" && exec > >(tee "$GAMEDIR/log.txt") 2>&1

# Saves (localStorage) stay in the port's folder.
export XDG_DATA_HOME="$GAMEDIR/conf"
mkdir -p "$XDG_DATA_HOME"
export SDL_GAMECONTROLLERCONFIG="$sdl_controllerconfig"

HOST="$GAMEDIR/$DEVICE_ARCH/bin/screenkit-host"
if [ ! -x "$HOST" ]; then
  pm_message "${config.name} has no build for $DEVICE_ARCH"
  sleep 5
  pm_finish
  exit 1
fi

$GPTOKEYB "screenkit-host" &
pm_platform_helper "$HOST"
"$HOST" --fullscreen "$GAMEDIR/app.skpkg"
pm_finish
`
}

export function portmasterJson(config, slug, { arches, description, genres = [] }) {
  const script = `${scriptName(config.name)}.sh`
  return JSON.stringify({
    version: 4,
    name: `${slug}.zip`,
    items: [script, slug],
    items_opt: [],
    attr: {
      title: config.name,
      porter: ['ScreenKit'],
      desc: description,
      desc_md: null,
      inst: 'Ready to run: nothing else to install.',
      inst_md: null,
      genres,
      image: { screenshot: 'screenshot.png', cover: 'cover.png' },
      rtr: true,
      exp: false,
      runtime: [],
      store: [],
      availability: 'full',
      reqs: [],
      arch: arches.map((arch) => PORTMASTER_ARCH[arch]),
    },
  }, null, 2) + '\n'
}

function portmasterFormat({ outDir, staging, stagedByArch, config, slug, sources, description, genres }) {
  const root = join(staging, 'portmaster')
  rmSync(root, { recursive: true, force: true })
  const port = join(root, slug)
  const arches = Object.keys(stagedByArch)
  // One package for every CPU, in <arch>/ beside one shared copy of the app.
  for (const arch of arches) {
    const staged = stagedByArch[arch]
    mkdirSync(join(port, PORTMASTER_ARCH[arch]), { recursive: true })
    for (const part of ['bin', 'lib']) {
      cpSync(join(staged, part), join(port, PORTMASTER_ARCH[arch], part), { recursive: true, verbatimSymlinks: true })
    }
  }
  cpSync(join(stagedByArch[arches[0]], 'app.skpkg'), join(port, 'app.skpkg'), { recursive: true })
  const script = `${scriptName(config.name)}.sh`
  write(join(root, script), portmasterScript(config, slug), 0o755)
  write(join(port, 'port.json'), portmasterJson(config, slug, { arches, description, genres }))
  write(join(port, 'gameinfo.xml'),
        '<?xml version="1.0"?>\n<gameList>\n  <game>\n' +
        `    <path>./${xml(script)}</path>\n    <name>${xml(config.name)}</name>\n` +
        `    <desc>${xml(description)}</desc>\n    <image>./${slug}/screenshot.png</image>\n` +
        '  </game>\n</gameList>\n')
  write(join(port, 'README.md'),
        `# ${config.name}\n\n${description}\n\nBuilt with [ScreenKit](https://github.com/promentol/ScreenKit) ` +
        `for ${arches.map((a) => PORTMASTER_ARCH[a]).join(', ')}. Saves are kept in \`conf/\`.\n`)
  write(join(port, 'screenshot.png'), encodePng(splashImage(sources, 640, 480), { opaque: true }))
  write(join(port, 'cover.png'), encodePng(contain(sources.icon, 512, 512, { background: sources.background }), { opaque: true }))
  const archive = join(outDir, `${slug}.zip`)
  zip(root, archive, [script, slug])
  return [archive]
}

// ---- Flatpak ----------------------------------------------------------------------

export function flatpakManifest(config, slug) {
  const id = config.appId
  return `# ${config.name}: the Flatpak build of a ScreenKit app, over files \`screenkit build
# linux\` built (the host carries its own SDL3 and engine; <video> is off, as the
# runtime has no libvlc). Build it with:
#   flatpak-builder --force-clean --repo=repo build ${id}.yml
#   flatpak build-bundle repo ${id}.flatpak ${id}
app-id: ${id}
runtime: org.freedesktop.Platform
runtime-version: '${FLATPAK_RUNTIME}'
sdk: org.freedesktop.Sdk
command: ${id}
finish-args:
  - --share=ipc
  - --share=network
  - --socket=wayland
  - --socket=fallback-x11
  - --socket=pulseaudio
  - --device=all
modules:
  - name: ${slug}
    buildsystem: simple
    build-commands:
      - mkdir -p /app/screenkit /app/bin
      - cp -R bin lib app.skpkg /app/screenkit/
      - install -Dm755 ${id} /app/screenkit/${id}
      - ln -s /app/screenkit/${id} /app/bin/${id}
      - cp -R share /app/
    sources:
      - type: dir
        path: files
`
}

export function flatpakMetainfo(config, description) {
  return `<?xml version="1.0" encoding="UTF-8"?>
<component type="desktop-application">
  <id>${xml(config.appId)}</id>
  <name>${xml(config.name)}</name>
  <summary>${xml(description)}</summary>
  <metadata_license>CC0-1.0</metadata_license>
  <launchable type="desktop-id">${xml(config.appId)}.desktop</launchable>
  <releases>
    <release version="${xml(config.versionName)}"/>
  </releases>
  <content_rating type="oars-1.1"/>
</component>
`
}

function flatpakFormat({ outDir, staged, arch, config, slug, description, fullscreen, log }) {
  if (!FLATPAK_ARCH[arch]) {
    log(`[screenkit] flatpak: no ${arch} runtime (Flathub builds x86_64 and aarch64); skipped`)
    return []
  }
  const dir = join(outDir, `flatpak-${arch}`)
  rmSync(dir, { recursive: true, force: true })
  const files = join(dir, 'files')
  cpSync(staged, files, { recursive: true, verbatimSymlinks: true })
  linuxIcons(config, files, { exec: config.appId })
  write(join(files, config.appId), linuxLauncher(config, { fullscreen }), 0o755)
  write(join(files, 'share/metainfo', `${config.appId}.metainfo.xml`), flatpakMetainfo(config, description))
  const manifest = join(dir, `${config.appId}.yml`)
  write(manifest, flatpakManifest(config, slug))
  const builder = spawnSync('sh', ['-c', 'command -v flatpak-builder'], { encoding: 'utf8' })
  if (builder.status !== 0) {
    log(`[screenkit] flatpak ${arch}: manifest ready; on Linux with flatpak-builder, in ${dir}:`)
    log(`    flatpak-builder --arch=${FLATPAK_ARCH[arch]} --force-clean --repo=repo build ${config.appId}.yml && ` +
        `flatpak build-bundle --arch=${FLATPAK_ARCH[arch]} repo ${config.appId}.flatpak ${config.appId}`)
    return [manifest]
  }
  run('flatpak-builder', [`--arch=${FLATPAK_ARCH[arch]}`, '--force-clean', '--repo=repo', 'build', `${config.appId}.yml`],
      'flatpak-builder', { cwd: dir, stdio: 'inherit' })
  const bundle = join(outDir, `${config.appId}-${config.versionName}-${arch}.flatpak`)
  run('flatpak', ['build-bundle', `--arch=${FLATPAK_ARCH[arch]}`, 'repo', bundle, config.appId], 'flatpak build-bundle',
      { cwd: dir })
  return [manifest, bundle]
}

// ---- all of it ----------------------------------------------------------------------

export function buildLinux({ root, pkgDir, arches, engines, config, formats = ['desktop'], fullscreen = true,
                             out = 'dist-linux', hostBuild = dockerHost, log = console.log }) {
  if (!existsSync(join(pkgDir, 'manifest.json'))) throw new CliError(`no package at ${pkgDir}`)
  const outDir = resolve(root, out)
  const staging = join(outDir, '.staging')
  mkdirSync(staging, { recursive: true })
  const slug = slugOf(config.name)
  const sources = loadSources(config)
  const pkg = readPackageJson(root)
  const linux = config.platformConfig || {}
  const description = linux.description || pkg.description || `${config.name}, a ScreenKit app`

  // One host per CPU and video setting the formats need, built once.
  const builds = new Map()
  const staged = (arch, video) => {
    const key = `${arch}:${video}`
    if (!builds.has(key)) {
      const { engine } = engines[arch]
      const build = hostBuild(arch, engine, video, log)
      builds.set(key, stageApp(join(staging, `${arch}-${video ? 'video' : 'novideo'}`), { build, engine, arch, pkgDir }))
    }
    return builds.get(key)
  }

  const written = []
  for (const format of formats) {
    const video = wantsVideo(format, config)
    if (format === 'portmaster') {
      const stagedByArch = Object.fromEntries(arches.map((arch) => [arch, staged(arch, video)]))
      written.push(...portmasterFormat({ outDir, staging, stagedByArch, config, slug, sources, description,
                                         genres: (linux.portmaster && linux.portmaster.genres) || [] }))
      continue
    }
    for (const arch of arches) {
      const args = { outDir, staging, staged: staged(arch, video), arch, config, slug, sources, description, fullscreen, log }
      if (format === 'desktop') written.push(...desktopFormat(args))
      else if (format === 'batocera') written.push(...batoceraFormat(args))
      else if (format === 'flatpak') written.push(...flatpakFormat(args))
    }
  }
  rmSync(staging, { recursive: true, force: true })
  for (const file of written) log(`[screenkit] linux: ${file}`)
  return written
}
