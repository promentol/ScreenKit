import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { deflateSync } from 'node:zlib'

import { ICNS_TYPES, readIco, readIcns, writeIco, writeIcns } from '../src/assets/containers.js'
import { defaultIcon, initialOf } from '../src/assets/default-icon.js'
import { androidResources, linuxIcons, loadSources, macosIcon, splashImage, windowsIcon } from '../src/assets/generate.js'
import {
  contain, cover, createImage, decodePng, drawImage, encodePng, parseColor, resize,
} from '../src/assets/png.js'

const pixel = (image, x, y) => Array.from(image.data.subarray((y * image.width + x) * 4, (y * image.width + x) * 4 + 4))

function gradient(width, height) {
  const image = createImage(width, height)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const o = (y * width + x) * 4
      image.data.set([x * 7 & 255, y * 13 & 255, (x + y) & 255, x % 3 ? 255 : 128], o)
    }
  }
  return image
}

test('png: encode then decode returns the same pixels, RGBA and RGB', () => {
  const image = gradient(37, 23)
  const back = decodePng(encodePng(image))
  assert.equal(back.width, 37)
  assert.equal(back.height, 23)
  assert.deepEqual(back.data, image.data)

  const opaque = createImage(9, 5, [10, 20, 30, 255])
  const png = encodePng(opaque)
  assert.equal(png[25], 2, 'an all-opaque image is written as RGB')
  assert.deepEqual(decodePng(png).data, opaque.data)
})

// A PNG built by hand, so the decoder is checked against more than its own encoder.
function handmade(width, height, colorType, depth, rows, extra = []) {
  const crcTable = []
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    crcTable[n] = c >>> 0
  }
  const crc = (b) => {
    let c = 0xffffffff
    for (const v of b) c = crcTable[(c ^ v) & 0xff] ^ (c >>> 8)
    return (c ^ 0xffffffff) >>> 0
  }
  const chunk = (type, body) => {
    const head = Buffer.alloc(8)
    head.writeUInt32BE(body.length)
    head.write(type, 4, 'latin1')
    const tail = Buffer.alloc(4)
    tail.writeUInt32BE(crc(Buffer.concat([head.subarray(4), body])))
    return Buffer.concat([head, body, tail])
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(width)
  ihdr.writeUInt32BE(height, 4)
  ihdr[8] = depth
  ihdr[9] = colorType
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr),
    ...extra.map(([type, body]) => chunk(type, body)),
    chunk('IDAT', deflateSync(Buffer.concat(rows.map((r) => Buffer.from(r))))), chunk('IEND', Buffer.alloc(0)),
  ])
}

test('png: palette, 2-bit, transparency, grey+alpha and 16-bit decode', () => {
  // 4x1, 2-bit palette, filter 0: indices 0 1 2 3; index 1 half transparent.
  const palette = Buffer.from([255, 0, 0, 0, 255, 0, 0, 0, 255, 9, 9, 9])
  const pal = decodePng(handmade(4, 1, 3, 2, [[0, 0b00011011]], [['PLTE', palette], ['tRNS', Buffer.from([255, 128])]]))
  assert.deepEqual(pixel(pal, 0, 0), [255, 0, 0, 255])
  assert.deepEqual(pixel(pal, 1, 0), [0, 255, 0, 128])
  assert.deepEqual(pixel(pal, 3, 0), [9, 9, 9, 255])

  // Grey + alpha, 8-bit, the Sub filter: (100, 200), then +(10, 20).
  const ga = decodePng(handmade(2, 1, 4, 8, [[1, 100, 200, 10, 20]]))
  assert.deepEqual(pixel(ga, 1, 0), [110, 110, 110, 220])

  // 16-bit RGB keeps the high byte; the Up filter on the second row.
  const deep = decodePng(handmade(1, 2, 2, 16, [[0, 1, 2, 3, 4, 5, 6], [2, 1, 0, 1, 0, 1, 0]]))
  assert.deepEqual(pixel(deep, 0, 0), [1, 3, 5, 255])
  assert.deepEqual(pixel(deep, 0, 1), [2, 4, 6, 255])

  // 1-bit grey scales to 0 and 255.
  const bits = decodePng(handmade(3, 1, 0, 1, [[0, 0b10100000]]))
  assert.deepEqual([pixel(bits, 0, 0)[0], pixel(bits, 1, 0)[0], pixel(bits, 2, 0)[0]], [255, 0, 255])

  assert.throws(() => decodePng(Buffer.from('not a png')), /not a PNG/)
})

test('png: resize averages areas, without darkening transparent edges', () => {
  const image = createImage(4, 4, [0, 0, 0, 0])
  drawImage(image, createImage(2, 4, [200, 100, 0, 255]), 0, 0)
  const small = resize(image, 2, 1)
  assert.deepEqual(pixel(small, 0, 0), [200, 100, 0, 255])
  assert.deepEqual(pixel(small, 1, 0), [0, 0, 0, 0])
  const half = resize(image, 1, 1)
  assert.deepEqual(pixel(half, 0, 0), [200, 100, 0, 128], 'half covered: the colour kept, the alpha halved')

  const up = resize(createImage(2, 2, [1, 2, 3, 255]), 7, 5)
  assert.equal(up.width, 7)
  assert.deepEqual(pixel(up, 6, 4), [1, 2, 3, 255])
})

test('png: contain letterboxes, cover crops, colours parse', () => {
  const wide = createImage(40, 10, [255, 0, 0, 255])
  const boxed = contain(wide, 20, 20)
  assert.deepEqual(pixel(boxed, 10, 10), [255, 0, 0, 255])
  assert.deepEqual(pixel(boxed, 10, 1), [0, 0, 0, 0])
  const cropped = cover(wide, 20, 20)
  assert.deepEqual(pixel(cropped, 10, 1), [255, 0, 0, 255])
  assert.deepEqual(parseColor('#0f1420'), [15, 20, 32, 255])
  assert.deepEqual(parseColor('#abc'), [170, 187, 204, 255])
  assert.throws(() => parseColor('teal'), /not a colour/)
})

test('containers: icns and ico hold the PNGs they were given', () => {
  const pngs = new Map(ICNS_TYPES.map(([, size]) => [size, encodePng(createImage(2, 2, [size & 255, 0, 0, 255]))]))
  const icns = readIcns(writeIcns(pngs))
  assert.deepEqual(icns.map((e) => e.type), ICNS_TYPES.map(([type]) => type))
  assert.deepEqual(decodePng(icns.find((e) => e.type === 'ic10').data).data.slice(0, 1), Uint8Array.of(1024 & 255))

  const ico = readIco(writeIco([16, 256].map((size) => ({ size, png: encodePng(createImage(size, size, [0, 0, 255, 255])) }))))
  assert.deepEqual(ico.map((e) => e.size), [16, 256])
  assert.equal(decodePng(ico[1].data).width, 256)
})

test('default icon: the initial, light on dark and dark on light', () => {
  assert.equal(initialOf('sudoku'), 'S')
  assert.equal(initialOf('@scope/3d-demo'), 'S')
  assert.equal(initialOf('!!'), 'A')
  const dark = defaultIcon('Sudoku', '#101010', 70)
  assert.equal(dark.width, 70)
  assert.deepEqual(pixel(dark, 0, 0), [16, 16, 16, 255])
  const lit = Array.from({ length: 70 * 70 }, (_, i) => dark.data[i * 4]).filter((v) => v > 200).length
  assert.ok(lit > 50, 'the glyph is drawn in a light colour')
  const light = defaultIcon('Sudoku', '#f0f0f0', 70)
  assert.ok(Array.from({ length: 70 * 70 }, (_, i) => light.data[i * 4]).some((v) => v < 50))
})

test('generate: the Android resource tree overlays the host names', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'sk-res-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const config = { appId: 'com.example.sudoku', name: 'Sudoku', backgroundColor: '#123456', icon: null, splash: null }
  const files = androidResources(config, dir).map((f) => f.slice(dir.length + 1)).sort()
  for (const name of ['drawable/icon.xml', 'drawable-anydpi-v26/icon.xml', 'drawable/banner.xml',
                      'drawable/screenkit_splash.xml', 'drawable/screenkit_splash_icon.xml',
                      'values/screenkit_brand.xml', 'drawable-xhdpi/screenkit_banner.png',
                      'drawable-nodpi/screenkit_splash_image.png', 'drawable-xxxhdpi/screenkit_launcher.png',
                      'drawable-mdpi/screenkit_foreground.png']) {
    assert.ok(files.includes(name), name)
  }
  assert.match(readFileSync(join(dir, 'values/screenkit_brand.xml'), 'utf8'), /#123456/)
  assert.equal(decodePng(readFileSync(join(dir, 'drawable-xxxhdpi/screenkit_launcher.png'))).width, 192)
  assert.equal(decodePng(readFileSync(join(dir, 'drawable-xxxhdpi/screenkit_foreground.png'))).width, 432)
  const banner = decodePng(readFileSync(join(dir, 'drawable-xhdpi/screenkit_banner.png')))
  assert.deepEqual([banner.width, banner.height], [640, 360])
  assert.deepEqual(pixel(banner, 0, 0), [0x12, 0x34, 0x56, 255])
})

test('generate: splash crops the source, else centres the icon; desktop icons', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'sk-desk-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const config = { appId: 'com.example.sudoku', name: 'Sudoku', backgroundColor: '#000000', icon: null, splash: null }
  const sources = loadSources(config)
  const plain = splashImage(sources, 100, 50)
  assert.deepEqual(pixel(plain, 0, 0), [0, 0, 0, 255])
  sources.splash = createImage(300, 300, [9, 8, 7, 255])
  assert.deepEqual(pixel(splashImage(sources, 100, 50), 0, 0), [9, 8, 7, 255])

  linuxIcons(config, dir)
  assert.ok(existsSync(join(dir, 'share/icons/hicolor/256x256/apps/com.example.sudoku.png')))
  assert.match(readFileSync(join(dir, 'share/applications/com.example.sudoku.desktop'), 'utf8'),
               /Name=Sudoku\nExec=com.example.sudoku\nIcon=com.example.sudoku/)
  windowsIcon(config, join(dir, 'app.ico'))
  assert.equal(readIco(readFileSync(join(dir, 'app.ico'))).length, 7)
  macosIcon(config, join(dir, 'AppIcon.icns'))
  assert.equal(readIcns(readFileSync(join(dir, 'AppIcon.icns'))).length, ICNS_TYPES.length)
})
