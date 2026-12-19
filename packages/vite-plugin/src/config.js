// loadAppConfig -- the app's own vite.config, made ready to merge under
// screenkit() in a vite.screenkit.config.js that `screenkit init` writes:
//
//   export default defineConfig(async (env) =>
//     mergeConfig({ plugins: [screenkit()] }, await loadAppConfig(appConfig, env)))
//
// An app config may be an object, a promise of one, or a function of
// { command, mode, ... } returning either -- so it is resolved for this command
// and mode first.
//
// Then the browser-only part is taken out: any @vitejs/plugin-legacy the app
// config brings (a browser preset, such as the Blits example app's
// `--browser_version` builds). screenkit() adds legacy() with the exact options
// `screenkit bundle` reads, and two copies in one build write two output shapes
// into the same directory. Its plugins are found by name -- plugin-legacy names
// every one of them `vite:legacy-*` -- through nested arrays and promises, the
// forms Vite itself accepts in `plugins`.

const LEGACY_PREFIX = 'vite:legacy'

/**
 * @param {object | Promise<object> | ((env: object) => object | Promise<object>)} appConfig
 * @param {object} env  what Vite passes a config function: { command, mode, ... }
 * @param {{ warn?: (message: string) => void }} [options]
 */
export async function loadAppConfig(appConfig, env, { warn = (m) => console.warn(m) } = {}) {
  const resolved = (await (typeof appConfig === 'function' ? appConfig(env) : appConfig)) ?? {}
  if (!resolved.plugins) return resolved
  const removed = []
  const plugins = await withoutLegacy(resolved.plugins, removed)
  if (removed.length > 0) {
    warn(
      `[screenkit] left out the app config's own @vitejs/plugin-legacy (${removed.length} plugin(s)): ` +
        'screenkit() adds legacy() with the output `screenkit bundle` reads',
    )
  }
  return { ...resolved, plugins }
}

async function withoutLegacy(plugins, removed) {
  const out = []
  for (const entry of await plugins) {
    const plugin = await entry
    if (Array.isArray(plugin)) {
      out.push(await withoutLegacy(plugin, removed))
    } else if (plugin && typeof plugin.name === 'string' && plugin.name.startsWith(LEGACY_PREFIX)) {
      removed.push(plugin.name)
    } else {
      out.push(plugin)
    }
  }
  return out
}
