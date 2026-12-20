// A small argument parser, so the CLI keeps to node: built-ins.
//
//   parseArgs(argv, { values: ['--out', '--size'], flags: ['--force'] })
//     -> { positionals: [...], values: { out: '...' }, flags: { force: true } }
//
// `--name value` and `--name=value` both work for a value option. Anything else
// that starts with `-` is an error naming it, so a typo never runs as a path.

import { UsageError } from './errors.js'

/**
 * @param {string[]} argv
 * @param {{ values?: string[], flags?: string[] }} spec
 */
export function parseArgs(argv, { values = [], flags = [] } = {}) {
  const out = { positionals: [], values: {}, flags: {} }
  const key = (name) => name.replace(/^--/, '')
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === '--help' || arg === '-h') {
      out.flags.help = true
      continue
    }
    const eq = arg.indexOf('=')
    const name = arg.startsWith('--') && eq > 0 ? arg.slice(0, eq) : arg
    if (values.includes(name)) {
      const value = eq > 0 && name !== arg ? arg.slice(eq + 1) : argv[++i]
      if (!value || (name === arg && value.startsWith('-'))) throw new UsageError(`${name} needs a value`)
      out.values[key(name)] = value
    } else if (flags.includes(arg)) {
      out.flags[key(arg)] = true
    } else if (arg.startsWith('-')) {
      throw new UsageError(`unknown option "${arg}"`)
    } else {
      out.positionals.push(arg)
    }
  }
  return out
}
