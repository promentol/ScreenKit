// Which bundler the project already uses. ScreenKit never swaps it: `init`
// writes a ScreenKit config *for that bundler*, and every command runs the
// bundler with that config.
//
// Evidence, strongest first:
//   1. a config file in the project root (vite.config.*, webpack.config.*), or
//      an esbuild build script -- a file the `build` script runs that imports
//      esbuild;
//   2. the bundler in package.json dependencies;
//   3. the bundler named by the `dev` / `build` scripts.
// The first level that names anything decides. Two bundlers at the same level
// is an error unless --bundler picks one: guessing would build the wrong app.

import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { CliError } from '../errors.js'

/** Bundlers with an adapter, in the order they are reported. */
export const SUPPORTED = Object.freeze(['vite', 'webpack', 'esbuild'])
/** Bundlers recognised only to say they are not supported yet. */
export const KNOWN = Object.freeze(['rspack', 'rollup', 'parcel', 'rsbuild', 'farm'])

const CONFIG_EXTENSIONS = ['js', 'mjs', 'cjs', 'ts', 'mts', 'cts']
const CONFIG_BASENAMES = {
  vite: 'vite.config',
  webpack: 'webpack.config',
  rspack: 'rspack.config',
  rollup: 'rollup.config',
  rsbuild: 'rsbuild.config',
  farm: 'farm.config',
}
// What each bundler's package is called, for dependencies and scripts.
const PACKAGES = {
  vite: ['vite'],
  webpack: ['webpack', 'webpack-cli', 'webpack-dev-server'],
  esbuild: ['esbuild'],
  rspack: ['@rspack/core', '@rspack/cli'],
  rollup: ['rollup'],
  parcel: ['parcel'],
  rsbuild: ['@rsbuild/core'],
  farm: ['@farmfe/core'],
}
const COMMANDS = {
  vite: /(^|[\s;&|])vite(\s|$)/,
  webpack: /(^|[\s;&|])webpack(-dev-server)?(\s|$)/,
  esbuild: /(^|[\s;&|])esbuild(\s|$)/,
  rspack: /(^|[\s;&|])rspack(\s|$)/,
  rollup: /(^|[\s;&|])rollup(\s|$)/,
  parcel: /(^|[\s;&|])parcel(\s|$)/,
  rsbuild: /(^|[\s;&|])rsbuild(\s|$)/,
  farm: /(^|[\s;&|])farm(\s|$)/,
}

export function readPackageJson(root) {
  const file = join(root, 'package.json')
  if (!existsSync(file)) throw new CliError(`no package.json in ${root} -- run screenkit from your app's root, or pass --root`)
  try {
    return JSON.parse(readFileSync(file, 'utf8'))
  } catch (err) {
    throw new CliError(`cannot read ${file}: ${err.message}`)
  }
}

/** The app's own config file for `name`, or undefined. */
export function findConfig(root, name) {
  const base = CONFIG_BASENAMES[name]
  if (!base) return undefined
  for (const ext of CONFIG_EXTENSIONS) {
    const file = `${base}.${ext}`
    if (existsSync(join(root, file))) return file
  }
  return undefined
}

/**
 * The script file the `build` script runs with node, when it imports esbuild:
 * `node build.mjs`, `node ./scripts/build.js --prod`.
 */
export function findEsbuildScript(root, pkg) {
  for (const script of [pkg.scripts?.build, pkg.scripts?.dev]) {
    if (!script) continue
    for (const match of script.matchAll(/(?:^|[\s;&|])node\s+((?:--\S+\s+)*)([^\s;&|]+\.(?:m?js|cjs))/g)) {
      const file = match[2].replace(/^\.\//, '')
      const path = join(root, file)
      if (!existsSync(path)) continue
      const text = readFileSync(path, 'utf8')
      if (/(?:from\s+|require\(\s*|import\(\s*)['"]esbuild['"]/.test(text)) return file
    }
  }
  return undefined
}

/**
 * @param {string} root
 * @param {{ bundler?: string }} [options]
 * @returns {{ name: string, supported: boolean, configFile?: string, evidence: string }}
 */
export function detectBundler(root, { bundler } = {}) {
  const pkg = readPackageJson(root)
  const all = [...SUPPORTED, ...KNOWN]

  if (bundler) {
    if (!all.includes(bundler)) {
      throw new CliError(`--bundler takes ${SUPPORTED.join(', ')}, not "${bundler}"`)
    }
    return describe(root, pkg, bundler, '--bundler')
  }

  const levels = [
    [
      'config file',
      all.filter((name) => (name === 'esbuild' ? findEsbuildScript(root, pkg) : findConfig(root, name))),
    ],
    [
      'package.json dependencies',
      all.filter((name) => PACKAGES[name].some((p) => pkg.dependencies?.[p] || pkg.devDependencies?.[p])),
    ],
    [
      'package.json scripts',
      all.filter((name) => [pkg.scripts?.dev, pkg.scripts?.build, pkg.scripts?.start].some((s) => s && COMMANDS[name].test(s))),
    ],
  ]

  for (const [evidence, found] of levels) {
    if (found.length === 0) continue
    // A webpack project lists esbuild (a minifier, a loader) far more often than
    // it is an esbuild project; below the config-file level, the other wins.
    const names = evidence === 'config file' ? found : found.length > 1 ? found.filter((n) => n !== 'esbuild') : found
    if (names.length > 1) {
      throw new CliError(
        `this project has more than one bundler (${names.join(', ')}, by its ${evidence}). ` +
          `Pick the one that builds the app: --bundler ${names.filter((n) => SUPPORTED.includes(n)).join('|') || names[0]}`,
      )
    }
    return describe(root, pkg, names[0], evidence)
  }

  throw new CliError(
    `no bundler found in ${root}: no ${SUPPORTED.join(', ')} config, dependency or script. ` +
      'ScreenKit builds the app with the bundler it already uses -- run this from the app\'s root.',
  )
}

function describe(root, pkg, name, evidence) {
  const supported = SUPPORTED.includes(name)
  const configFile = name === 'esbuild' ? findEsbuildScript(root, pkg) : findConfig(root, name)
  return { name, supported, configFile, evidence }
}

/** Throws unless the detected bundler has a ScreenKit adapter. */
export function requireSupported(detected) {
  if (detected.supported) return
  throw new CliError(
    `this project builds with ${detected.name} (found by its ${detected.evidence}), which ScreenKit does not support yet. ` +
      `Supported: ${SUPPORTED.join(', ')}.`,
  )
}

/** UI and rendering frameworks in the app, so `init` and `doctor` can say what they found. */
export function detectFrameworks(pkg) {
  const deps = { ...pkg.dependencies, ...pkg.devDependencies }
  const known = {
    '@lightningjs/blits': 'Lightning 3 (Blits)',
    '@lightningjs/renderer': 'Lightning 3 renderer',
    'pixi.js': 'PixiJS',
    phaser: 'Phaser',
    three: 'three.js',
    'shaka-player': 'Shaka Player',
  }
  return Object.keys(known)
    .filter((dep) => deps[dep])
    .map((dep) => known[dep])
}
