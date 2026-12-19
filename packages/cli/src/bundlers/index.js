// The adapter for a detected bundler. Each one runs the app's own bundler with
// the ScreenKit config `screenkit init` wrote for it.

import { CliError } from '../errors.js'
import { requireSupported } from './detect.js'
import * as vite from './vite.js'

const ADAPTERS = { vite }

export function adapterFor(detected) {
  requireSupported(detected)
  const adapter = ADAPTERS[detected.name]
  if (!adapter) {
    throw new CliError(
      `this project builds with ${detected.name}; its ScreenKit adapter is not written yet. ` +
        `Available today: ${Object.keys(ADAPTERS).join(', ')}.`,
    )
  }
  return adapter
}
