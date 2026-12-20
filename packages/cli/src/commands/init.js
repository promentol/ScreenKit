// screenkit init -- add ScreenKit to an existing project, in place:
//   - the ScreenKit config for the bundler it already uses
//   - screenkit:dev / screenkit:build / screenkit:run scripts
//   - the @screenkit packages (and what the bundler needs) as devDependencies
//   - dist-screenkit/ and app.skpkg/ in .gitignore
// Nothing that already exists is changed unless --force is given, so running
// it twice changes nothing the second time.

import { spawnSync } from 'node:child_process'
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

import { parseArgs } from '../args.js'
import { detectBundler, detectFrameworks, readPackageJson } from '../bundlers/detect.js'
import { adapterFor } from '../bundlers/index.js'
import { installedVersion } from '../bundlers/vite.js'
import { CliError, UsageError } from '../errors.js'

export const USAGE = `usage: screenkit init [--root <dir>] [--bundler <name>] [--force]

  Add ScreenKit to an existing app: a ScreenKit config for the bundler it
  already uses (your own config is reused, never edited), npm scripts,
  devDependencies and .gitignore entries.

  --root <dir>        the app (default: the current directory)
  --bundler <name>    vite, webpack or esbuild, when the project has more than one
  --force             rewrite the ScreenKit config even if it exists`

export const SCRIPTS = Object.freeze({
  'screenkit:dev': 'screenkit dev',
  'screenkit:build': 'screenkit build',
  'screenkit:run': 'screenkit run macos',
})
const GITIGNORE = ['dist-screenkit/', 'app.skpkg/', 'app.skpkg.js']

/**
 * @returns {{ changes: string[], bundler: string, frameworks: string[] }}
 */
export function init({ root, bundler, force = false }) {
  const pkg = readPackageJson(root)
  const detected = detectBundler(root, { bundler })
  const adapter = adapterFor(detected)
  const changes = []

  // The config.
  const project = adapter.describeProject(root)
  const { file, contents } = adapter.screenkitConfig({ appConfig: project.appConfig, packageType: pkg.type })
  if (project.screenkitConfig && !force) {
    changes.push(`kept ${project.screenkitConfig} (--force rewrites it)`)
  } else {
    writeFileSync(join(root, file), contents)
    changes.push(`${project.screenkitConfig ? 'rewrote' : 'wrote'} ${file}${project.appConfig ? ` (reuses ${project.appConfig})` : ''}`)
  }

  // package.json: scripts and devDependencies, only where missing.
  const text = readFileSync(join(root, 'package.json'), 'utf8')
  const indent = text.match(/^(\s+)"/m)?.[1] ?? '  '
  const next = structuredClone(pkg)
  next.scripts ??= {}
  for (const [name, command] of Object.entries(SCRIPTS)) {
    if (next.scripts[name] === undefined) {
      next.scripts[name] = command
      changes.push(`added script ${name}: ${command}`)
    }
  }
  const has = (dep) => next.dependencies?.[dep] || next.devDependencies?.[dep]
  for (const [dep, range] of Object.entries(devDependencies(adapter, root))) {
    if (has(dep)) continue
    next.devDependencies ??= {}
    next.devDependencies[dep] = range
    changes.push(`added devDependency ${dep}@${range}`)
  }
  if (JSON.stringify(next) !== JSON.stringify(pkg)) {
    writeFileSync(join(root, 'package.json'), `${JSON.stringify(next, null, indent)}\n`)
  }

  // .gitignore.
  const ignoreFile = join(root, '.gitignore')
  const ignored = existsSync(ignoreFile) ? readFileSync(ignoreFile, 'utf8') : ''
  const lines = new Set(ignored.split(/\r?\n/).map((l) => l.trim()))
  const missing = GITIGNORE.filter((entry) => !lines.has(entry) && !lines.has(`/${entry}`) && !gitIgnores(root, entry))
  if (missing.length) {
    const prefix = ignored && !ignored.endsWith('\n') ? '\n' : ''
    appendFileSync(ignoreFile, `${prefix}${ignored ? '\n' : ''}# ScreenKit build output\n${missing.join('\n')}\n`)
    changes.push(`added ${missing.join(', ')} to .gitignore`)
  }

  return { changes, bundler: detected.name, frameworks: detectFrameworks(pkg) }
}

/** True when git already ignores `entry` here (a parent .gitignore, a global one). */
function gitIgnores(root, entry) {
  // As written: `dist-screenkit/` with its slash, so a directory pattern matches
  // an output that has not been built yet.
  const probe = spawnSync('git', ['check-ignore', '-q', '--no-index', entry], { cwd: root })
  return probe.status === 0
}

/** The adapter's devDependencies, with @vitejs/plugin-legacy matched to the app's Vite major. */
function devDependencies(adapter, root) {
  const deps = { ...adapter.DEV_DEPENDENCIES }
  const vite = deps['@vitejs/plugin-legacy'] && installedVersion(root, 'vite')
  // Without Vite installed yet, the default range stands.
  if (vite) deps['@vitejs/plugin-legacy'] = `^${vite.split('.')[0]}.0.0`
  return deps
}

export async function run(args) {
  const { flags, values, positionals } = parseArgs(args, { values: ['--root', '--bundler'], flags: ['--force'] })
  if (flags.help) {
    console.log(USAGE)
    return 0
  }
  if (positionals.length) throw new UsageError(`unexpected argument "${positionals[0]}"`)
  const root = resolve(values.root ?? '.')
  const result = init({ root, bundler: values.bundler, force: flags.force })
  console.log(`[screenkit] ${result.bundler} project${result.frameworks.length ? ` using ${result.frameworks.join(', ')}` : ''}`)
  for (const change of result.changes) console.log(`  ${change}`)
  if (result.changes.some((c) => c.startsWith('added devDependency'))) console.log('\nnext: npm install, then npm run screenkit:dev')
  else console.log('\nnext: npm run screenkit:dev')
  return 0
}
