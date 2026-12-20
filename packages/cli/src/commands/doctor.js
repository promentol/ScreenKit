// screenkit doctor -- everything `dev`, `build` and `run` need, checked before
// they need it, each failure with the one line that fixes it.

import { spawnSync } from 'node:child_process'
import { resolve } from 'node:path'

import { parseArgs } from '../args.js'
import { runtimeVersion } from '../bundle.js'
import { detectBundler, detectFrameworks, readPackageJson } from '../bundlers/detect.js'
import { adapterFor } from '../bundlers/index.js'
import { UsageError } from '../errors.js'
import { hermescBytecodeVersion, pinnedHermesc } from '../hermesc.js'
import { resolveHost } from '../host.js'

export const USAGE = `usage: screenkit doctor [--root <dir>] [--bundler <name>] [--host <path>]

  Check the app, its bundler, the pinned hermesc and the ScreenKit host.
  Exits 1 when anything that would stop a build or a run is wrong.`

const MIN_NODE = 20

/** The checks for a project, in the order they are reported. */
export function checks({ root, bundler, host }) {
  const state = {}
  const list = [
    {
      name: 'Node.js',
      run: () => {
        const major = Number(process.versions.node.split('.')[0])
        return major >= MIN_NODE
          ? { ok: true, detail: process.versions.node }
          : { ok: false, detail: process.versions.node, fix: `ScreenKit needs Node ${MIN_NODE} or newer` }
      },
    },
    {
      name: 'bundler',
      run: () => {
        const pkg = readPackageJson(root)
        const detected = detectBundler(root, { bundler })
        state.adapter = adapterFor(detected)
        const frameworks = detectFrameworks(pkg)
        return { ok: true, detail: `${detected.name} (${detected.evidence})${frameworks.length ? `, with ${frameworks.join(', ')}` : ''}` }
      },
    },
    // The adapter's own checks are spliced in here once the bundler is known.
    { name: 'adapter', adapter: true },
    {
      name: 'runtime version',
      run: () => ((state.runtime = runtimeVersion()), { ok: true, detail: String(state.runtime) }),
    },
    {
      name: 'hermesc',
      run: () => {
        state.bytecode = hermescBytecodeVersion(pinnedHermesc())
        return { ok: true, detail: `pinned, emits bytecode version ${state.bytecode}` }
      },
    },
    {
      name: 'screenkit-host (macos)',
      run: () => {
        const found = resolveHost('macos', { host })
        const probe = spawnSync(found.path, ['--bytecode-version'], { encoding: 'utf8', timeout: 10_000 })
        const runs = Number(probe.stdout?.trim())
        if (probe.status !== 0 || !Number.isInteger(runs)) {
          return { ok: false, detail: `${found.path} did not answer --bytecode-version`, fix: 'rebuild the host, or point --host at a current one' }
        }
        if (state.bytecode !== undefined && runs !== state.bytecode) {
          return {
            ok: false,
            detail: `${found.path} runs bytecode version ${runs}; the pinned hermesc emits ${state.bytecode}`,
            fix: 'use a host built from the same ScreenKit release as this CLI',
          }
        }
        return { ok: true, detail: `${found.path} (from ${found.source}), bytecode version ${runs}` }
      },
    },
  ]
  return { list, state }
}

/** Runs every check; a check that throws fails with its message. */
export async function doctor(options, report = () => {}) {
  const { list, state } = checks(options)
  const results = []
  const runOne = async (check) => {
    let result
    try {
      result = await check.run()
    } catch (err) {
      result = { ok: false, detail: err.message.split('\n')[0] }
    }
    results.push({ name: check.name, ...result })
    report(results.at(-1))
  }
  for (const check of list) {
    if (!check.adapter) {
      await runOne(check)
      continue
    }
    if (!state.adapter) continue // the bundler check failed and said why
    for (const adapterCheck of state.adapter.doctorChecks?.(options.root) ?? []) await runOne(adapterCheck)
  }
  return results
}

export async function run(args) {
  const { flags, values, positionals } = parseArgs(args, { values: ['--root', '--bundler', '--host'] })
  if (flags.help) {
    console.log(USAGE)
    return 0
  }
  if (positionals.length) throw new UsageError(`unexpected argument "${positionals[0]}"`)
  const root = resolve(values.root ?? '.')
  console.log(`screenkit doctor: ${root}\n`)
  const results = await doctor({ root, bundler: values.bundler, host: values.host }, (r) => {
    const mark = r.ok ? '✓' : r.warn ? '!' : '✗'
    console.log(`  ${mark} ${r.name}: ${r.detail}`)
    if (!r.ok && r.fix) console.log(`      → ${r.fix}`)
  })
  const failed = results.filter((r) => !r.ok && !r.warn).length
  console.log(failed ? `\n${failed} problem(s) found.` : '\nEverything ScreenKit needs is in place.')
  return failed ? 1 : 0
}
