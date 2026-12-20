// PNG in plain JavaScript, for the icons and splash screens `screenkit build`
// generates: decode any non-interlaced PNG to RGBA, resize, composite, encode.
// Node's zlib does the compression; nothing native is installed.
//
// An image is { width, height, data }, data a Uint8Array of straight
// (not premultiplied) RGBA, 4 bytes a pixel, rows top to bottom.

import { deflateSync, inflateSync } from 'node:zlib'

const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

const CRC_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    table[n] = c >>> 0
  }
  return table
})()

function crc32(bytes) {
  let c = 0xffffffff
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

export function createImage(width, height, rgba = [0, 0, 0, 0]) {
  if (!(width > 0 && height > 0)) throw new Error(`image size ${width}x${height}`)
  const data = new Uint8Array(width * height * 4)
  for (let i = 0; i < data.length; i += 4) {
    data[i] = rgba[0]; data[i + 1] = rgba[1]; data[i + 2] = rgba[2]; data[i + 3] = rgba[3]
  }
  return { width, height, data }
}

/** '#rgb', '#rrggbb' or '#rrggbbaa' -> [r, g, b, a]. */
export function parseColor(value) {
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.exec(String(value || '').trim())
  if (!m) throw new Error(`"${value}" is not a colour: #rrggbb`)
  let hex = m[1]
  if (hex.length === 3) hex = hex.split('').map((c) => c + c).join('')
  if (hex.length === 6) hex += 'ff'
  return [0, 2, 4, 6].map((i) => parseInt(hex.slice(i, i + 2), 16))
}

// ---- decode ---------------------------------------------------------------------

function paeth(a, b, c) {
  const p = a + b - c
  const pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c)
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c
}

export function decodePng(buffer) {
  const bytes = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer)
  if (bytes.length < 8 || !bytes.subarray(0, 8).equals(SIGNATURE)) throw new Error('not a PNG file')
  let offset = 8
  let header = null
  let palette = null
  let transparency = null
  const idat = []
  while (offset + 8 <= bytes.length) {
    const length = bytes.readUInt32BE(offset)
    const type = bytes.toString('latin1', offset + 4, offset + 8)
    const body = bytes.subarray(offset + 8, offset + 8 + length)
    offset += 12 + length
    if (type === 'IHDR') {
      header = {
        width: body.readUInt32BE(0), height: body.readUInt32BE(4), depth: body[8], colorType: body[9],
        interlace: body[12],
      }
    } else if (type === 'PLTE') palette = body
    else if (type === 'tRNS') transparency = body
    else if (type === 'IDAT') idat.push(body)
    else if (type === 'IEND') break
  }
  if (!header) throw new Error('PNG without a header')
  const { width, height, depth, colorType, interlace } = header
  if (interlace) throw new Error('interlaced PNGs are not supported: save it without interlacing')
  const channels = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[colorType]
  if (!channels || ![1, 2, 4, 8, 16].includes(depth)) throw new Error(`PNG colour type ${colorType}, depth ${depth}`)
  if (colorType === 3 && !palette) throw new Error('palette PNG without a palette')

  const raw = inflateSync(Buffer.concat(idat))
  const bitsPerPixel = channels * depth
  const stride = Math.ceil((width * bitsPerPixel) / 8)
  const bpp = Math.max(1, bitsPerPixel >> 3)
  if (raw.length < height * (stride + 1)) throw new Error('truncated PNG data')

  const out = new Uint8Array(width * height * 4)
  let previous = new Uint8Array(stride)
  let row = new Uint8Array(stride)
  const max = (1 << depth) - 1
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)]
    const line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1))
    for (let i = 0; i < stride; i++) {
      const a = i >= bpp ? row[i - bpp] : 0
      const b = previous[i]
      const c = i >= bpp ? previous[i - bpp] : 0
      let v = line[i]
      if (filter === 1) v += a
      else if (filter === 2) v += b
      else if (filter === 3) v += (a + b) >> 1
      else if (filter === 4) v += paeth(a, b, c)
      else if (filter !== 0) throw new Error(`PNG filter ${filter}`)
      row[i] = v & 0xff
    }
    // One sample: 16-bit keeps its high byte; below 8 bits, scaled to 0..255.
    const sample = (index) => {
      if (depth === 8) return row[index]
      if (depth === 16) return row[index * 2]
      const bit = index * depth
      const value = (row[bit >> 3] >> (8 - depth - (bit & 7))) & max
      return colorType === 3 ? value : Math.round((value * 255) / max)
    }
    // The unscaled value, which is what tRNS compares against.
    const rawSample = (index) => {
      if (depth === 16) return (row[index * 2] << 8) | row[index * 2 + 1]
      if (depth === 8) return row[index]
      const bit = index * depth
      return (row[bit >> 3] >> (8 - depth - (bit & 7))) & max
    }
    for (let x = 0; x < width; x++) {
      const o = (y * width + x) * 4
      if (colorType === 6) {
        for (let k = 0; k < 4; k++) out[o + k] = sample(x * 4 + k)
      } else if (colorType === 2) {
        for (let k = 0; k < 3; k++) out[o + k] = sample(x * 3 + k)
        out[o + 3] = 255
        if (transparency && transparency.length >= 6 &&
            [0, 1, 2].every((k) => rawSample(x * 3 + k) === transparency.readUInt16BE(k * 2))) {
          out[o + 3] = 0
        }
      } else if (colorType === 0) {
        const g = sample(x)
        out[o] = out[o + 1] = out[o + 2] = g
        out[o + 3] = transparency && transparency.length >= 2 && rawSample(x) === transparency.readUInt16BE(0) ? 0 : 255
      } else if (colorType === 4) {
        const g = sample(x * 2)
        out[o] = out[o + 1] = out[o + 2] = g
        out[o + 3] = sample(x * 2 + 1)
      } else {
        const index = sample(x)
        out[o] = palette[index * 3]; out[o + 1] = palette[index * 3 + 1]; out[o + 2] = palette[index * 3 + 2]
        out[o + 3] = transparency && index < transparency.length ? transparency[index] : 255
      }
    }
    const swap = previous
    previous = row
    row = swap
  }
  return { width, height, data: out }
}

// ---- encode ---------------------------------------------------------------------

function chunk(type, body) {
  const head = Buffer.alloc(8)
  head.writeUInt32BE(body.length, 0)
  head.write(type, 4, 'latin1')
  const tail = Buffer.alloc(4)
  tail.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), body])), 0)
  return Buffer.concat([head, body, tail])
}

/**
 * Encode as an 8-bit PNG: RGBA, or RGB when { opaque: true } (or when every
 * pixel is opaque anyway). Each row gets whichever filter leaves it smallest.
 */
export function encodePng(image, { opaque } = {}) {
  const { width, height, data } = image
  let rgb = opaque
  if (rgb === undefined) {
    rgb = true
    for (let i = 3; i < data.length; i += 4) if (data[i] !== 255) { rgb = false; break }
  }
  const channels = rgb ? 3 : 4
  const stride = width * channels
  const out = Buffer.alloc(height * (stride + 1))
  let previous = new Uint8Array(stride)
  const line = new Uint8Array(stride)
  const candidates = [0, 1, 2, 3, 4].map(() => new Uint8Array(stride))
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const s = (y * width + x) * 4
      const d = x * channels
      line[d] = data[s]; line[d + 1] = data[s + 1]; line[d + 2] = data[s + 2]
      if (!rgb) line[d + 3] = data[s + 3]
    }
    let best = 0
    let bestScore = Infinity
    for (let f = 0; f < 5; f++) {
      const c = candidates[f]
      let score = 0
      for (let i = 0; i < stride; i++) {
        const a = i >= channels ? line[i - channels] : 0
        const b = previous[i]
        const cc = i >= channels ? previous[i - channels] : 0
        const predicted = f === 0 ? 0 : f === 1 ? a : f === 2 ? b : f === 3 ? (a + b) >> 1 : paeth(a, b, cc)
        const v = (line[i] - predicted) & 0xff
        c[i] = v
        score += v < 128 ? v : 256 - v
      }
      if (score < bestScore) { bestScore = score; best = f }
    }
    out[y * (stride + 1)] = best
    out.set(candidates[best], y * (stride + 1) + 1)
    previous = Uint8Array.from(line)
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(width, 0)
  ihdr.writeUInt32BE(height, 4)
  ihdr[8] = 8
  ihdr[9] = rgb ? 2 : 6
  return Buffer.concat([SIGNATURE, chunk('IHDR', ihdr), chunk('IDAT', deflateSync(out, { level: 9 })),
                        chunk('IEND', Buffer.alloc(0))])
}

// ---- resize and composite -------------------------------------------------------

/**
 * Resize to width x height by area averaging (each output pixel the mean of
 * the source area it covers), in premultiplied alpha so transparent edges do
 * not darken. Exact for downscaling, which is what icons need; upscaling gives
 * the nearest source pixel, smoothed at the seams.
 */
export function resize(image, width, height) {
  if (width === image.width && height === image.height) return { width, height, data: Uint8Array.from(image.data) }
  const { width: sw, height: sh, data: src } = image
  const out = new Uint8Array(width * height * 4)
  const sx = sw / width, sy = sh / height
  // Per-axis spans: for each output index, the source indices and their weights.
  const spans = (count, scale, limit) => {
    const result = []
    for (let i = 0; i < count; i++) {
      const start = i * scale
      const end = Math.max(start + 1e-9, (i + 1) * scale)
      const from = Math.floor(start)
      const to = Math.min(limit, Math.ceil(end))
      const indices = [], weights = []
      for (let k = from; k < to; k++) {
        const w = Math.min(end, k + 1) - Math.max(start, k)
        if (w > 0) { indices.push(k); weights.push(w) }
      }
      if (!indices.length) { indices.push(Math.min(limit - 1, from)); weights.push(1) }
      const total = weights.reduce((a, b) => a + b, 0)
      result.push({ indices, weights: weights.map((w) => w / total) })
    }
    return result
  }
  const xs = spans(width, sx, sw)
  const ys = spans(height, sy, sh)
  for (let y = 0; y < height; y++) {
    const ry = ys[y]
    for (let x = 0; x < width; x++) {
      const rx = xs[x]
      let r = 0, g = 0, b = 0, a = 0
      for (let j = 0; j < ry.indices.length; j++) {
        const row = ry.indices[j] * sw
        const wy = ry.weights[j]
        for (let i = 0; i < rx.indices.length; i++) {
          const o = (row + rx.indices[i]) * 4
          const w = wy * rx.weights[i]
          const alpha = src[o + 3] * w
          r += src[o] * alpha; g += src[o + 1] * alpha; b += src[o + 2] * alpha; a += alpha
        }
      }
      const o = (y * width + x) * 4
      if (a > 0) {
        out[o] = Math.round(r / a); out[o + 1] = Math.round(g / a); out[o + 2] = Math.round(b / a)
        out[o + 3] = Math.round(a)
      }
    }
  }
  return { width, height, data: out }
}

/** Draw src over dst at (x, y), source-over, in place. */
export function drawImage(dst, src, x, y) {
  for (let j = 0; j < src.height; j++) {
    const ty = y + j
    if (ty < 0 || ty >= dst.height) continue
    for (let i = 0; i < src.width; i++) {
      const tx = x + i
      if (tx < 0 || tx >= dst.width) continue
      const s = (j * src.width + i) * 4
      const d = (ty * dst.width + tx) * 4
      const sa = src.data[s + 3] / 255
      if (sa === 0) continue
      const da = dst.data[d + 3] / 255
      const oa = sa + da * (1 - sa)
      for (let k = 0; k < 3; k++) {
        dst.data[d + k] = Math.round((src.data[s + k] * sa + dst.data[d + k] * da * (1 - sa)) / oa)
      }
      dst.data[d + 3] = Math.round(oa * 255)
    }
  }
  return dst
}

/** The image scaled to fit inside w x h (aspect kept), centred on a canvas of that size. */
export function contain(image, width, height, { scale = 1, background = [0, 0, 0, 0] } = {}) {
  const fit = Math.min(width / image.width, height / image.height) * scale
  const w = Math.max(1, Math.round(image.width * fit))
  const h = Math.max(1, Math.round(image.height * fit))
  const canvas = createImage(width, height, background)
  return drawImage(canvas, resize(image, w, h), Math.round((width - w) / 2), Math.round((height - h) / 2))
}

/** The image scaled to cover w x h (aspect kept), centre-cropped. */
export function cover(image, width, height, { background = [0, 0, 0, 0] } = {}) {
  const fit = Math.max(width / image.width, height / image.height)
  const w = Math.max(width, Math.round(image.width * fit))
  const h = Math.max(height, Math.round(image.height * fit))
  const canvas = createImage(width, height, background)
  return drawImage(canvas, resize(image, w, h), Math.round((width - w) / 2), Math.round((height - h) / 2))
}
