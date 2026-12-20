// The `vite dev` half (src/dev.js): what a ScreenKit window loads the app from.

import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, describe, test } from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'

import { ROUTES, createSseHotChannel, entryFromHtml, lowerForHermes, runnerScript } from '../src/dev.js'

const REPO = fileURLToPath(new URL('../../../', import.meta.url))
const made = []
after(() => made.forEach((dir) => rmSync(dir, { recursive: true, force: true })))

function hermesc() {
  return execFileSync(process.execPath, [join(REPO, 'tools/prebuilts/fetch.mjs'), '--hermesc'], { encoding: 'utf8' })
    .trim()
    .split('\n')
    .pop()
}

/** Every Vite in the tree: the workspace's and any example's own (7 and 8). */
function vites() {
  const found = new Map()
  for (const dir of [REPO, ...['lightning3-blits', 'lightning3-shaders'].map((e) => join(REPO, 'examples', e))]) {
    const pkg = join(dir, 'node_modules', 'vite', 'package.json')
    if (existsSync(pkg)) found.set(JSON.parse(readFileSync(pkg, 'utf8')).version.split('.')[0], join(dir, 'node_modules', 'vite'))
  }
  return found
}

describe('entryFromHtml', () => {
  test('the module script index.html loads, made root-relative', () => {
    assert.equal(entryFromHtml('<script type="module" src="/src/main.js"></script>'), '/src/main.js')
    assert.equal(entryFromHtml("<script src='./src/index.ts' type=module></script>"), '/src/index.ts')
    assert.equal(entryFromHtml('<script src="/legacy.js"></script><script type="module" src="src/a.js"></script>'), '/src/a.js')
    assert.equal(entryFromHtml('<script type="module">inline()</script>'), undefined)
  })
})

describe('runnerScript', () => {
  for (const [major, dir] of vites()) {
    test(`Vite ${major}'s module runner becomes a script the pinned hermesc compiles`, () => {
      const script = runnerScript(readFileSync(join(dir, 'dist/node/module-runner.js'), 'utf8'))
      assert.match(script, /globalThis\.__screenkitModuleRunner = \{ [^}]*"ModuleRunner": ModuleRunner/)
      assert.doesNotMatch(script, /import\.meta\.resolve\(|\b(?:return|await)\s+import\(/)
      const out = mkdtempSync(join(tmpdir(), 'screenkit-runner-'))
      made.push(out)
      writeFileSync(join(out, 'runner.js'), script)
      const run = spawnSync(hermesc(), ['-w', '-emit-binary', '-out', join(out, 'runner.hbc'), join(out, 'runner.js')], { encoding: 'utf8' })
      assert.equal(run.status, 0, run.stderr)
    })
  }

  test('a runner without one export list is refused', () => {
    assert.throws(() => runnerScript('export const a = 1\nexport const b = 2\n'), /one export list/)
  })
})

describe('lowerForHermes', () => {
  test('only what Hermes rejects, with inlined helpers; anything else is untouched', async () => {
    const plain = 'class A { #x = 1; static { } }\nconst y = a?.b ?? c\n'
    assert.deepEqual(await lowerForHermes(plain, 'a.js', 'esm'), { code: plain, map: null })
    const { code, map } = await lowerForHermes('export async function* g() { for await (const x of y) yield x }', 'g.js', 'esm')
    assert.doesNotMatch(code, /async function\*|for await/)
    assert.doesNotMatch(code, /\brequire\(|^import\b/m)
    assert.match(code, /export\s*\{|export function g/)
    assert.ok(map)
  })
})

describe('the SSE hot channel', () => {
  test('send writes an event to every client; receive dispatches custom events; connect is announced', () => {
    const channel = createSseHotChannel()
    const writes = []
    const client = { write: (line) => writes.push(line), on() {}, end() {} }
    const seen = []
    channel.on('vite:client:connect', () => seen.push('connect'))
    channel.on('app:ping', (data, from) => {
      seen.push(data)
      from.send({ type: 'custom', event: 'app:pong' })
    })
    channel.subscribe(client)
    channel.receive({ type: 'custom', event: 'app:ping', data: 42 })
    channel.receive({ type: 'update', updates: [] })
    channel.send({ type: 'full-reload' })
    assert.deepEqual(seen, ['connect', 42])
    assert.deepEqual(writes, ['data: {"type":"custom","event":"app:pong"}\n\n', 'data: {"type":"full-reload"}\n\n'])
    assert.equal(channel.clients, 1)
  })
})

describe('a dev server with screenkit()', () => {
  test('serves the entry, the runner, module-runner code and the cache answer', async (t) => {
    const app = mkdtempSync(join(fileURLToPath(new URL('./', import.meta.url)), '.dev-app-'))
    made.push(app)
    mkdirSync(join(app, 'src'))
    writeFileSync(join(app, 'package.json'), JSON.stringify({ type: 'module' }))
    writeFileSync(join(app, 'index.html'), '<script type="module" src="/src/main.js"></script>')
    writeFileSync(join(app, 'src/main.js'), "import { two } from './two.js'\nexport const four = two * 2\n")
    writeFileSync(join(app, 'src/two.js'), 'export const two = 2\n')
    const vite = await import(pathToFileURL(createRequire(join(app, 'package.json')).resolve('vite')).href)
    const { default: screenkit } = await import('../src/index.js')
    const server = await vite.createServer({
      root: app,
      configFile: false,
      logLevel: 'silent',
      plugins: [screenkit({ root: app, discovery: false })],
      server: { port: 0, host: '127.0.0.1' },
    })
    await server.listen()
    t.after(() => server.close())
    const base = server.resolvedUrls.local[0].replace(/\/$/, '')

    const info = await (await fetch(base + ROUTES.client)).json()
    assert.equal(info.entry, '/src/main.js')
    const runner = await (await fetch(base + info.runner)).text()
    assert.match(runner, /__screenkitModuleRunner/)

    const invoke = async (data) =>
      (await fetch(base + info.invoke, {
        method: 'POST',
        body: JSON.stringify({ type: 'custom', event: 'vite:invoke', data: { name: 'fetchModule', id: '1', data } }),
      })).json()
    const first = await invoke(['/src/main.js', undefined, { cached: false }])
    assert.match(first.result.code, /__vite_ssr_import__\("\/src\/two\.js"/)
    assert.match(first.result.code, /__vite_ssr_exportName__\("four"/)
    assert.deepEqual(await invoke(['/src/main.js', undefined, { cached: true }]), { result: { cache: true } })

    // An edit invalidates it: the cache answer becomes code again.
    writeFileSync(join(app, 'src/main.js'), "import { two } from './two.js'\nexport const four = two + two\n")
    await server.environments.screenkit.moduleGraph.invalidateAll()
    const edited = await invoke(['/src/main.js', undefined, { cached: true }])
    assert.match(edited.result.code, /two \+ /)
  })
})
