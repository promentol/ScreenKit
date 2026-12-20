// ScreenKit Go devices in `screenkit dev`: the footer, and --device matching.

import assert from 'node:assert/strict'
import { test } from 'node:test'

import { devicesKey, formatDevices, matchDevice } from '../src/devices.js'

const devices = [
  { id: 'a1', name: 'Living Room', platform: 'android' },
  { id: 'b2', name: 'Apple TV', platform: 'tvos' },
]

test('the footer numbers devices and names their platform', () => {
  assert.equal(
    formatDevices(devices),
    '[screenkit] ScreenKit Go devices -- press a number to open the app there, r reloads all, q quits\n' +
      '  1  Living Room  (Android TV)\n  2  Apple TV  (Apple TV)',
  )
  assert.match(formatDevices([]), /no ScreenKit Go devices yet/)
})

test('--device matches an id, then a name, then a name prefix, case-insensitively', () => {
  assert.equal(matchDevice(devices, 'b2').name, 'Apple TV')
  assert.equal(matchDevice(devices, 'Living Room').id, 'a1')
  assert.equal(matchDevice(devices, 'living').id, 'a1')
  assert.equal(matchDevice(devices, 'kitchen'), undefined)
  assert.equal(matchDevice(devices, undefined), undefined)
})

test('the list key changes when a device comes or goes', () => {
  assert.notEqual(devicesKey(devices), devicesKey(devices.slice(1)))
  assert.equal(devicesKey(devices), devicesKey([...devices]))
})
