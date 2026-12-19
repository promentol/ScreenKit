// The `vite dev` half: a ScreenKit window runs the app from this dev server.
//
// Vite does the work -- watching, transforming, the module graph, HMR -- through
// its Environment API (Architecture.md 6.2-6.3). This file only gives the TV a
// way in:
//
//   environments.screenkit   a dev environment for the ScreenKit runtime: Vite's
//                            module-runner transform (Hermes has no ES-module
//                            loader), every dependency through the pipeline
//                            (noExternal, so the Lightning fixes see them), browser
//                            resolution, and syntax lowered for the pinned Hermes
//
//   /@screenkit/client.json  the app's entry, from index.html, and the runner's URL
//   /@screenkit/runner.js    the app's own vite/module-runner, as a script
//   /@screenkit/invoke       POST: a module-runner request (fetchModule, ...)
//   /@screenkit/events       Server-Sent Events: what the environment sends
//                            (update, full-reload, custom events)
//   /@screenkit/send         POST: what the runner sends back
//
// Plain HTTP and SSE rather than a WebSocket of its own: the runtime has fetch
// and EventSource on every platform, and a second socket server would have to
// share Vite's upgrade handler. runtime/js/dev-client.js is the other side.

import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

export const ENVIRONMENT = 'screenkit'
export const ROUTES = Object.freeze({
  client: '/@screenkit/client.json',
  runner: '/@screenkit/runner.js',
  invoke: '/@screenkit/invoke',
  events: '/@screenkit/events',
  send: '/@screenkit/send',
})

// What the pinned Hermes cannot run, and nothing else: async generators,
// `for await` and the regex `v` flag. Lowered by esbuild, which inlines its
// helpers -- the device has no package to import a helper from. Only a file that
// uses one pays for the transform.
const HERMES_UNSUPPORTED = Object.freeze({ 'async-generator': false, 'for-await': false, 'regexp-set-notation': false })
const NEEDS_LOWERING = /\basync\s*(?:function\s*)?\*|\bfor\s+await\b|\/[dgimsuy]*v[dgimsuy]*\b/
const SCRIPT = /\.(?:[cm]?[jt]sx?|vue|svelte|blits)(?:$|\?)/

/** The `<script type="module" src>` index.html loads: the app's entry. */
export function entryFromHtml(html) {
  for (const tag of html.matchAll(/<script\b([^>]*)>/gi)) {
    const attrs = tag[1]
    if (!/\btype\s*=\s*["']?module/i.test(attrs)) continue
    const src = /\bsrc\s*=\s*["']([^"']+)["']/i.exec(attrs)
    if (src) return src[1].startsWith('/') ? src[1] : `/${src[1].replace(/^\.\//, '')}`
  }
  return undefined
}

/**
 * vite/module-runner as a classic script: its one `export { ... }` becomes a
 * global, `__screenkitModuleRunner`. It imports nothing, so no bundling is needed.
 */
export function runnerScript(source) {
  const match = /\nexport\s*\{([^}]*)\};?\s*(?:\/\/# sourceMappingURL=\S*\s*)?$/.exec(source)
  if (!match) throw new Error('@screenkit/vite-plugin: vite/module-runner does not end in one export list')
  const names = match[1]
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => {
      const [local, exported = local] = part.split(/\s+as\s+/)
      return `${JSON.stringify(exported)}: ${local}`
    })
  // Two Node-only paths are module syntax a script cannot hold: Node's loader
  // hooks (`import.meta.resolve`) and the evaluator for external modules
  // (`import(file)`). Neither runs here -- dev-client.js has its own evaluator,
  // and the environment externalizes nothing -- so each becomes a throw.
  const body = source
    .slice(0, match.index)
    .replace(/\bimport\.meta\.resolve\(/g, '__screenkitUnsupported("import.meta.resolve")(')
    .replace(/\b(return|await)\s+import\(/g, '$1 __screenkitUnsupported("import()")(')
  const unsupported =
    'function __screenkitUnsupported(what) { return function () { throw new Error(what + " is not available in a ScreenKit runtime"); }; }'
  return `(function () {\n${unsupported}\n${body}\nglobalThis.__screenkitModuleRunner = { ${names.join(', ')} };\n})();\n`
}

/** What the optimizer crawls from: the entry index.html names, when there is one. */
function entriesFor(root) {
  try {
    const entry = entryFromHtml(readFileSync(join(root, 'index.html'), 'utf8'))
    return entry ? [entry.replace(/^\//, '')] : undefined
  } catch {
    return undefined
  }
}

/** A HotChannel that speaks SSE out and takes POSTs in. */
export function createSseHotChannel() {
  const clients = new Set()
  const listeners = new Map()
  const client = { send: (payload) => channel.send(payload) }
  const channel = {
    send(payload) {
      const line = `data: ${JSON.stringify(payload)}\n\n`
      for (const res of clients) res.write(line)
    },
    on(event, listener) {
      if (!listeners.has(event)) listeners.set(event, new Set())
      listeners.get(event).add(listener)
    },
    off(event, listener) {
      listeners.get(event)?.delete(listener)
    },
    listen() {},
    close() {
      for (const res of clients) res.end()
      clients.clear()
    },
    // Not part of HotChannel: the middleware's entry points.
    subscribe(res) {
      clients.add(res)
      res.on('close', () => clients.delete(res))
      for (const listener of listeners.get('vite:client:connect') ?? []) listener(undefined, client)
    },
    receive(payload) {
      if (payload?.type !== 'custom') return
      for (const listener of listeners.get(payload.event) ?? []) listener(payload.data, client)
    },
    get clients() {
      return clients.size
    },
  }
  return channel
}

async function readBody(req) {
  const chunks = []
  for await (const chunk of req) chunks.push(chunk)
  return JSON.parse(Buffer.concat(chunks).toString('utf8') || 'null')
}

function sendJson(res, status, value) {
  res.statusCode = status
  res.setHeader('content-type', 'application/json')
  res.end(JSON.stringify(value))
}

/** Lower what the pinned Hermes rejects; `format` 'esm' for a module, omitted for a script. */
export async function lowerForHermes(code, id, format) {
  if (!NEEDS_LOWERING.test(code)) return { code, map: null }
  const { transform } = await import('esbuild')
  const result = await transform(code, {
    loader: 'js',
    format,
    target: 'esnext',
    supported: HERMES_UNSUPPORTED,
    sourcemap: 'external',
    sourcefile: id,
  })
  return { code: result.code, map: result.map || null }
}

/** @returns {import('vite').Plugin[]} */
export function screenkitDev() {
  let vite
  let resolved
  const channel = createSseHotChannel()

  const environment = {
    name: 'screenkit:dev-environment',
    apply: 'serve',
    async config(config) {
      // The app's own Vite: a DevEnvironment from another copy would not be the
      // class this server's environments are.
      const root = config.root ?? process.cwd()
      vite = await import(pathToFileURL(createRequire(join(root, 'package.json')).resolve('vite')).href)
      return {
        environments: {
          [ENVIRONMENT]: {
            // A module-runner environment: Vite's SSR-style transform, which is
            // what ModuleRunner evaluates. It runs in a browser-like runtime, so
            // it resolves as a browser does, and it has no Node built-ins.
            consumer: 'server',
            resolve: {
              noExternal: true,
              builtins: [],
              conditions: ['module', 'browser', 'development|production'],
              mainFields: ['browser', 'module', 'jsnext:main', 'jsnext'],
            },
            define: { 'process.env.NODE_ENV': JSON.stringify('development') },
            // Dependencies pre-bundled to ESM, as for a browser: a package that
            // is CommonJS underneath (eventemitter3 under Pixi) exports nothing
            // through the module-runner transform alone. Lightning stays out, so
            // its build fixes still see each of its modules.
            optimizeDeps: {
              noDiscovery: false,
              entries: entriesFor(root),
              exclude: ['@lightningjs/blits', '@lightningjs/renderer', '@lightningjs/sdk', '@lightningjs/core'],
              // Bundled for a browser-like runtime: a server environment would
              // otherwise get Node's CommonJS interop, which imports node:module.
              ...(Number(vite.version.split('.')[0]) >= 8
                ? { rolldownOptions: { platform: 'browser' } }
                : { esbuildOptions: { platform: 'browser' } }),
            },
            dev: {
              createEnvironment(name, config) {
                return new vite.DevEnvironment(name, config, { hot: true, transport: channel })
              },
            },
          },
        },
      }
    },
    configResolved(config) {
      resolved = config
    },
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        const path = req.url?.split('?')[0]
        try {
          if (req.method === 'GET' && path === ROUTES.client) {
            const html = readFileSync(join(resolved.root, 'index.html'), 'utf8')
            const entry = entryFromHtml(html)
            if (!entry) return sendJson(res, 500, { error: 'index.html has no <script type="module" src>' })
            return sendJson(res, 200, { entry, runner: ROUTES.runner, invoke: ROUTES.invoke, events: ROUTES.events, send: ROUTES.send })
          }
          if (req.method === 'GET' && path === ROUTES.runner) {
            // The app's own Vite's runner, never one of ours: it has to speak
            // exactly this server's protocol.
            const file = createRequire(join(resolved.root, 'package.json')).resolve('vite/module-runner')
            const script = runnerScript(readFileSync(file, 'utf8'))
            const lowered = await lowerForHermes(script, file)
            res.setHeader('content-type', 'text/javascript')
            return res.end(lowered.code)
          }
          if (req.method === 'POST' && path === ROUTES.invoke) {
            const env = server.environments[ENVIRONMENT]
            return sendJson(res, 200, await env.hot.handleInvoke(await readBody(req)))
          }
          if (req.method === 'POST' && path === ROUTES.send) {
            channel.receive(await readBody(req))
            return sendJson(res, 200, { ok: true })
          }
          if (req.method === 'GET' && path === ROUTES.events) {
            res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive' })
            res.write(': screenkit\n\n')
            channel.subscribe(res)
            return undefined
          }
        } catch (err) {
          return sendJson(res, 500, { error: String(err?.stack ?? err) })
        }
        return next()
      })
    },
  }

  const lowering = {
    name: 'screenkit:hermes-lowering',
    apply: 'serve',
    enforce: 'post',
    applyToEnvironment: (env) => env.name === ENVIRONMENT,
    async transform(code, id) {
      if (!SCRIPT.test(id) || id.includes('\0')) return null
      const result = await lowerForHermes(code, id, 'esm')
      return result.map ? { code: result.code, map: result.map } : null
    },
  }

  return [environment, lowering]
}
