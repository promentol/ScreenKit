// The Vite adapter: the app's own Vite, run with vite.screenkit.config.*.
//
// The ScreenKit config is a file `screenkit init` writes beside the app's
// vite.config.* -- readable, editable, and the one place that says what
// ScreenKit changes. It imports the app's config and merges it under
// screenkit(); the browser build and its dist/ are never touched.
//
// Vite itself is resolved from the app, never from here, so a build runs on
// exactly the Vite the app pins (7 or 8).

import { existsSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

import { CliError } from '../errors.js'
import { findConfig } from './detect.js'

export const name = 'vite'
export const OUT_DIR = 'dist-screenkit'
const SCREENKIT_CONFIGS = ['vite.screenkit.config.js', 'vite.screenkit.config.mjs', 'vite.screenkit.config.ts', 'vite.screenkit.config.mts']

/** The ScreenKit config already in the project, or undefined. */
export function findScreenkitConfig(root) {
  return SCREENKIT_CONFIGS.find((file) => existsSync(join(root, file)))
}

/**
 * The file `init` writes, and its contents.
 * @param {{ appConfig?: string, packageType?: string }} project
 */
export function screenkitConfig({ appConfig, packageType }) {
  const typescript = appConfig && /\.m?ts$/.test(appConfig)
  // A package without "type": "module" still gets ESM: .mjs says so outright.
  const file = typescript ? 'vite.screenkit.config.ts' : packageType === 'module' ? 'vite.screenkit.config.js' : 'vite.screenkit.config.mjs'
  // A TypeScript config is imported without its extension, as TypeScript expects.
  const appImport = appConfig && (typescript ? `./${appConfig.replace(/\.m?ts$/, '')}` : `./${appConfig}`)

  const header = `// The ScreenKit build of this app, written by \`screenkit init\`.
//
// ${appConfig ? `Your ${appConfig} is left exactly as it is: this file reuses it and adds what` : 'This app has no vite.config, so this file is the whole ScreenKit build: what'}
// a TV build needs, so the browser build and its dist/ are untouched.
//
//   screenkit dev          this config on Vite's dev server, in a ScreenKit window
//   screenkit build        vite build with this config -> dist-screenkit/ -> app.skpkg/
//   screenkit run macos    build, then run app.skpkg in a ScreenKit window
//
// screenkit() adds:
//   - @vitejs/plugin-legacy, output only: SystemJS chunks, which \`screenkit bundle\`
//     resolves at build time (Hermes has no ES-module loader)
//   - core-js polyfills for the ES built-ins the pinned Hermes lacks
//   - the Lightning 3 / Blits build fixes, each failing the build if its target moves
//   - \`shaka-player\` resolved to @screenkit/shaka, over the platform's own player
//   - build.outDir 'dist-screenkit' and base '/' (a package is served from its root)
//
// Edit freely: \`screenkit init\` never overwrites this file without --force.
`

  const body = appConfig
    ? `import { defineConfig, mergeConfig } from 'vite'
import screenkit, { loadAppConfig } from '@screenkit/vite-plugin'

import appConfig from '${appImport}'

export default defineConfig(async (env) =>
  mergeConfig(
    // screenkit() first: its Lightning fixes are \`enforce: 'pre'\` transforms that
    // must see the renderer's source before the app's own plugins do.
    { plugins: [screenkit()] },
    // Your config, resolved for this command and mode, without a browser
    // legacy() preset of its own (screenkit() brings the one the packer reads).
    await loadAppConfig(appConfig, env),
  ),
)
`
    : `import { defineConfig } from 'vite'
import screenkit from '@screenkit/vite-plugin'

export default defineConfig({
  plugins: [screenkit()],
})
`
  return { file, contents: `${header}\n${body}` }
}

/** The project's Vite, imported from the app. */
export async function loadVite(root) {
  let entry
  try {
    entry = createRequire(join(root, 'package.json')).resolve('vite')
  } catch {
    throw new CliError(`vite is not installed in ${root} -- npm install -D vite`)
  }
  return import(pathToFileURL(entry).href)
}

/** The config every command runs with; refuses when `init` has not written it. */
export function requireScreenkitConfig(root) {
  const file = findScreenkitConfig(root)
  if (!file) {
    throw new CliError(`no vite.screenkit.config.* in ${root} -- run \`npx screenkit init\` to write one`)
  }
  return file
}

/** vite build with the ScreenKit config; resolves to the output directory. */
export async function build({ root, mode }) {
  const configFile = requireScreenkitConfig(root)
  const vite = await loadVite(root)
  await vite.build({ root, configFile: join(root, configFile), mode })
  return join(root, OUT_DIR)
}

export function describeProject(root) {
  return { appConfig: findConfig(root, 'vite'), screenkitConfig: findScreenkitConfig(root) }
}

/** What `init` adds to devDependencies when the app lacks it. */
export const DEV_DEPENDENCIES = Object.freeze({
  '@screenkit/cli': '*',
  '@screenkit/vite-plugin': '*',
  '@vitejs/plugin-legacy': '^8.2.3',
  terser: '^5.51.2',
})
