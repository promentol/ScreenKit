// The ScreenKit build of this app, written by `screenkit init`.
//
// Your vite.config.js is left exactly as it is: this file reuses it and adds what
// a TV build needs, so the browser build and its dist/ are untouched.
//
//   screenkit dev          this config on Vite's dev server, in a ScreenKit window
//   screenkit build        vite build with this config -> dist-screenkit/ -> app.skpkg/
//   screenkit run macos    build, then run app.skpkg in a ScreenKit window
//
// screenkit() adds:
//   - @vitejs/plugin-legacy, output only: SystemJS chunks, which `screenkit bundle`
//     resolves at build time (Hermes has no ES-module loader)
//   - core-js polyfills for the ES built-ins the pinned Hermes lacks
//   - the Lightning 3 / Blits build fixes, each failing the build if its target moves
//   - `shaka-player` resolved to @screenkit/shaka, over the platform's own player
//   - build.outDir 'dist-screenkit' and base '/' (a package is served from its root)
//
// Edit freely: `screenkit init` never overwrites this file without --force.

import { defineConfig, mergeConfig } from 'vite'
import screenkit, { loadAppConfig } from '@screenkit/vite-plugin'

import appConfig from './vite.config.js'

export default defineConfig(async (env) =>
  mergeConfig(
    // screenkit() first: its Lightning fixes are `enforce: 'pre'` transforms that
    // must see the renderer's source before the app's own plugins do.
    { plugins: [screenkit()] },
    // Your config, resolved for this command and mode, without a browser
    // legacy() preset of its own (screenkit() brings the one the packer reads).
    await loadAppConfig(appConfig, env),
  ),
)
