// The ScreenKit build of this app: its own vite.config.js, unchanged, plus
// @screenkit/vite-plugin -- a legacy (SystemJS) build and the Lightning/Blits
// fixes, written to dist-screenkit/. `npm run build:screenkit` then runs
// `screenkit bundle`, which packs that into app.skpkg/, the lazy
// /demos/loading page's chunk included.
//
// This file is ScreenKit's, not upstream's (lightning-js/blits-example-app).
import { defineConfig, mergeConfig } from 'vite'
import screenkit from '@screenkit/vite-plugin'

import appConfig from './vite.config.js'

export default defineConfig(async (env) => {
  // `npm --browser_version=chrome71-79 run ...` makes the app config merge a
  // browser preset: its own legacy() and a dist/legacy/... outDir and base. None
  // of that describes a TV build, so the preset is left out rather than fought.
  if (process.env.npm_config_browser_version) {
    console.warn(
      `[screenkit] ignoring --browser_version=${process.env.npm_config_browser_version}: ` +
        'the ScreenKit build targets the runtime, not a browser preset',
    )
    delete process.env.npm_config_browser_version
  }
  // screenkit() first: its Lightning fixes are `enforce: 'pre'` transforms that
  // must see Blits' and the renderer's source before Blits' own plugins do.
  return mergeConfig({ plugins: [screenkit()] }, await appConfig(env))
})
