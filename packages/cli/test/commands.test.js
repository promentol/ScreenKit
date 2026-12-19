// The command layer: argument parsing, bundler detection, `init`, and which
// host `run` picks. Building and packing are bundle.test.js's.

import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, test } from 'node:test'
import { fileURLToPath } from 'node:url'

import { parseArgs } from '../src/args.js'
import { detectBundler, findEsbuildScript } from '../src/bundlers/detect.js'
import { adapterFor } from '../src/bundlers/index.js'
import { screenkitConfig } from '../src/bundlers/vite.js'
import { init } from '../src/commands/init.js'
import { CliError, UsageError } from '../src/errors.js'
import { resolveHost } from '../src/host.js'

const BIN = fileURLToPath(new URL('../bin/screenkit.js', import.meta.url))

function project(files) {
  const dir = mkdtempSync(join(tmpdir(), 'screenkit-cli-'))
  for (const [name, contents] of Object.entries(files)) {
    mkdirSync(join(dir, name, '..'), { recursive: true })
    writeFileSync(join(dir, name), typeof contents === 'string' ? contents : JSON.stringify(contents, null, 2))
  }
  return dir
}

describe('parseArgs', () => {
  test('values in both spellings, flags, positionals', () => {
    const got = parseArgs(['macos', '--size', '640x480', '--root=app', '--no-build'], {
      values: ['--size', '--root'],
      flags: ['--no-build'],
    })
    assert.deepEqual(got, { positionals: ['macos'], values: { size: '640x480', root: 'app' }, flags: { 'no-build': true } })
  })

  test('an unknown option or a missing value is a usage error', () => {
    assert.throws(() => parseArgs(['--sise', '1x1'], { values: ['--size'] }), UsageError)
    assert.throws(() => parseArgs(['--size'], { values: ['--size'] }), /--size needs a value/)
    assert.throws(() => parseArgs(['--size', '--force'], { values: ['--size'], flags: ['--force'] }), /--size needs a value/)
  })
})

describe('detectBundler', () => {
  test('a vite config decides, even with esbuild in devDependencies', () => {
    const dir = project({ 'package.json': { devDependencies: { vite: '^8', esbuild: '^0.25' } }, 'vite.config.js': '' })
    assert.deepEqual(detectBundler(dir), { name: 'vite', supported: true, configFile: 'vite.config.js', evidence: 'config file' })
  })

  test('a webpack config', () => {
    const dir = project({ 'package.json': {}, 'webpack.config.cjs': 'module.exports = {}' })
    assert.equal(detectBundler(dir).name, 'webpack')
  })

  test('an esbuild script is the file the build script runs that imports esbuild', () => {
    const dir = project({
      'package.json': { scripts: { build: 'node --enable-source-maps ./scripts/build.mjs --prod' } },
      'scripts/build.mjs': "import * as esbuild from 'esbuild'\nawait esbuild.build({})",
    })
    assert.equal(findEsbuildScript(dir, JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'))), 'scripts/build.mjs')
    assert.deepEqual(detectBundler(dir), { name: 'esbuild', supported: true, configFile: 'scripts/build.mjs', evidence: 'config file' })
  })

  test('below the config level, esbuild beside another bundler is a tool, not the bundler', () => {
    const dir = project({ 'package.json': { devDependencies: { webpack: '^5', esbuild: '^0.25' } } })
    assert.deepEqual(detectBundler(dir), { name: 'webpack', supported: true, configFile: undefined, evidence: 'package.json dependencies' })
  })

  test('from scripts when nothing else names it', () => {
    const dir = project({ 'package.json': { scripts: { dev: 'vite --host' } } })
    assert.equal(detectBundler(dir).evidence, 'package.json scripts')
  })

  test('two configs are ambiguous unless --bundler picks one', () => {
    const dir = project({ 'package.json': {}, 'vite.config.ts': '', 'webpack.config.js': '' })
    assert.throws(() => detectBundler(dir), /more than one bundler \(vite, webpack.*--bundler vite\|webpack/)
    assert.equal(detectBundler(dir, { bundler: 'webpack' }).name, 'webpack')
    assert.throws(() => detectBundler(dir, { bundler: 'gulp' }), /--bundler takes vite, webpack, esbuild/)
  })

  test('a known bundler without an adapter is named, never built with Vite instead', () => {
    const dir = project({ 'package.json': { devDependencies: { parcel: '^2' } } })
    const detected = detectBundler(dir)
    assert.equal(detected.supported, false)
    assert.throws(() => adapterFor(detected), /builds with parcel.*does not support yet/)
  })

  test('nothing found, and no package.json', () => {
    assert.throws(() => detectBundler(project({ 'package.json': {} })), /no bundler found/)
    assert.throws(() => detectBundler(project({})), /no package.json/)
  })
})

describe('the generated vite config', () => {
  test('reuses the app config by its file name; .mjs where the package is not ESM', () => {
    assert.equal(screenkitConfig({ appConfig: 'vite.config.js', packageType: 'module' }).file, 'vite.screenkit.config.js')
    assert.equal(screenkitConfig({ appConfig: 'vite.config.js' }).file, 'vite.screenkit.config.mjs')
    const ts = screenkitConfig({ appConfig: 'vite.config.mts', packageType: 'module' })
    assert.equal(ts.file, 'vite.screenkit.config.ts')
    assert.match(ts.contents, /import appConfig from '\.\/vite\.config'\n/)
    assert.match(screenkitConfig({ appConfig: 'vite.config.js' }).contents, /mergeConfig\(\s*\/\/[^\n]*\n[^\n]*\n\s*\{ plugins: \[screenkit\(\)\] \}/)
  })

  test('without an app config it is the whole build', () => {
    const { contents } = screenkitConfig({ packageType: 'module' })
    assert.doesNotMatch(contents, /appConfig/)
    assert.match(contents, /plugins: \[screenkit\(\)\]/)
  })
})

describe('init', () => {
  const app = () =>
    project({
      'package.json': `{\n    "name": "tv-app",\n    "type": "module",\n    "scripts": { "dev": "vite" },\n    "devDependencies": { "vite": "^8.0.0", "terser": "^5.0.0" }\n}\n`,
      'vite.config.js': 'export default {}\n',
      '.gitignore': 'node_modules/',
    })

  test('writes the config, scripts, missing devDependencies and .gitignore, keeping indentation', () => {
    const dir = app()
    const { changes, bundler } = init({ root: dir })
    assert.equal(bundler, 'vite')
    assert.ok(existsSync(join(dir, 'vite.screenkit.config.js')))
    const text = readFileSync(join(dir, 'package.json'), 'utf8')
    assert.match(text, /^ {4}"name"/m, 'four-space indentation kept')
    const pkg = JSON.parse(text)
    assert.equal(pkg.scripts.dev, 'vite')
    assert.equal(pkg.scripts['screenkit:dev'], 'screenkit dev')
    assert.equal(pkg.devDependencies.terser, '^5.0.0', 'an existing range is never changed')
    assert.ok(pkg.devDependencies['@screenkit/vite-plugin'])
    assert.ok(pkg.devDependencies['@vitejs/plugin-legacy'])
    assert.equal(readFileSync(join(dir, '.gitignore'), 'utf8'), 'node_modules/\n\n# ScreenKit build output\ndist-screenkit/\napp.skpkg/\napp.skpkg.js\n')
    assert.ok(changes.some((c) => c.startsWith('wrote vite.screenkit.config.js')))
  })

  test('a second run changes nothing; --force rewrites only the config', () => {
    const dir = app()
    init({ root: dir })
    writeFileSync(join(dir, 'vite.screenkit.config.js'), '// mine\n')
    const before = ['package.json', '.gitignore'].map((f) => readFileSync(join(dir, f), 'utf8'))
    const again = init({ root: dir })
    assert.deepEqual(again.changes, ['kept vite.screenkit.config.js (--force rewrites it)'])
    assert.equal(readFileSync(join(dir, 'vite.screenkit.config.js'), 'utf8'), '// mine\n')
    assert.deepEqual(['package.json', '.gitignore'].map((f) => readFileSync(join(dir, f), 'utf8')), before)
    init({ root: dir, force: true })
    assert.match(readFileSync(join(dir, 'vite.screenkit.config.js'), 'utf8'), /written by `screenkit init`/)
  })

  test('.gitignore entries a parent repository already ignores are not repeated, even before a build', () => {
    const repo = mkdtempSync(join(tmpdir(), 'screenkit-repo-'))
    spawnSync('git', ['init', '-q'], { cwd: repo })
    writeFileSync(join(repo, '.gitignore'), 'dist-screenkit/\napp.skpkg/\n')
    const dir = join(repo, 'app')
    mkdirSync(dir)
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ type: 'module', devDependencies: { vite: '^8' } }))
    writeFileSync(join(dir, 'vite.config.js'), 'export default {}\n')
    const { changes } = init({ root: dir })
    assert.ok(changes.includes('added app.skpkg.js to .gitignore'), changes.join('\n'))
    assert.equal(readFileSync(join(dir, '.gitignore'), 'utf8'), '# ScreenKit build output\napp.skpkg.js\n')
  })

  test('the CLI reports a project it cannot init and exits 1', () => {
    const dir = project({ 'package.json': { devDependencies: { parcel: '^2' } } })
    const run = spawnSync(process.execPath, [BIN, 'init'], { cwd: dir, encoding: 'utf8' })
    assert.equal(run.status, 1, run.stderr)
    assert.match(run.stderr, /screenkit init: this project builds with parcel/)
  })

  test('a usage error exits 2', () => {
    const run = spawnSync(process.execPath, [BIN, 'run', 'macos', '--sise', '1x1'], { encoding: 'utf8' })
    assert.equal(run.status, 2, run.stderr)
    assert.match(run.stderr, /unknown option "--sise"/)
  })
})

describe('resolveHost', () => {
  const fakeHost = () => {
    const dir = mkdtempSync(join(tmpdir(), 'screenkit-host-'))
    const path = join(dir, 'screenkit-host')
    writeFileSync(path, '#!/bin/sh\n')
    chmodSync(path, 0o755)
    return path
  }
  const repoWithBuild = () => {
    const repo = mkdtempSync(join(tmpdir(), 'screenkit-repo-'))
    mkdirSync(join(repo, 'runtime', 'build', 'macos'), { recursive: true })
    const built = join(repo, 'runtime', 'build', 'macos', 'screenkit-host')
    writeFileSync(built, '#!/bin/sh\n')
    chmodSync(built, 0o755)
    return { repo, built }
  }

  test('--host, then SCREENKIT_HOST, then the monorepo build', () => {
    const { repo, built } = repoWithBuild()
    const flag = fakeHost()
    const env = fakeHost()
    assert.deepEqual(resolveHost('macos', { host: flag, env: { SCREENKIT_HOST: env }, repoRoot: repo }), { path: flag, source: '--host' })
    assert.deepEqual(resolveHost('macos', { env: { SCREENKIT_HOST: env }, repoRoot: repo }), { path: env, source: 'SCREENKIT_HOST' })
    assert.deepEqual(resolveHost('macos', { env: {}, repoRoot: repo }), { path: built, source: 'runtime/build/macos' })
  })

  test('nothing to run, a path that is not executable, an unknown platform', () => {
    const empty = mkdtempSync(join(tmpdir(), 'screenkit-repo-'))
    assert.throws(() => resolveHost('macos', { env: {}, repoRoot: empty }), /no screenkit-host found/)
    const notExec = join(empty, 'host')
    writeFileSync(notExec, '')
    assert.throws(() => resolveHost('macos', { env: { SCREENKIT_HOST: notExec }, repoRoot: empty }), /SCREENKIT_HOST names .* not an executable/)
    assert.throws(() => resolveHost('tvos', { env: {}, repoRoot: empty }), CliError)
    rmSync(empty, { recursive: true })
  })
})
