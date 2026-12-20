// The app id `screenkit bundle` writes into a manifest: what keys an app's
// localStorage on the device (runtime/js/dom-shim.js, "Storage").
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { appId } from '../src/bundle.js'

function app(name) {
  const dir = mkdtempSync(join(tmpdir(), 'screenkit-id-'))
  if (name !== undefined) writeFileSync(join(dir, 'package.json'), JSON.stringify({ name }))
  return dir
}

test('package.json name is the id', () => {
  assert.equal(appId(app('pixi-sudoku')), 'pixi-sudoku')
})

test('a scoped name folds to dots', () => {
  assert.equal(appId(app('@acme/tv-app')), 'acme.tv-app')
})

test('anything outside [A-Za-z0-9._-] becomes a dash', () => {
  assert.equal(appId(app('my app!')), 'my-app-')
})

test('no package.json: the directory names it', () => {
  const parent = mkdtempSync(join(tmpdir(), 'screenkit-id-'))
  const dir = join(parent, 'living-room')
  mkdirSync(dir)
  assert.equal(appId(dir), 'living-room')
})
