// Icon containers that hold PNGs: macOS .icns and Windows .ico. Both formats
// accept PNG entries as they are, so writing one is only a header and a table.

/** The .icns entries macOS reads, by type: [type, pixel size]. */
export const ICNS_TYPES = [
  ['icp4', 16], ['icp5', 32], ['ic11', 32], ['ic12', 64], ['ic07', 128], ['ic13', 256],
  ['ic08', 256], ['ic14', 512], ['ic09', 512], ['ic10', 1024],
]

/** pngs: a Map (or object) of pixel size -> PNG buffer, with every size ICNS_TYPES needs. */
export function writeIcns(pngs) {
  const get = (size) => (pngs instanceof Map ? pngs.get(size) : pngs[size])
  const parts = []
  for (const [type, size] of ICNS_TYPES) {
    const png = get(size)
    if (!png) throw new Error(`icns: no ${size}px image`)
    const head = Buffer.alloc(8)
    head.write(type, 0, 'latin1')
    head.writeUInt32BE(png.length + 8, 4)
    parts.push(head, png)
  }
  const body = Buffer.concat(parts)
  const head = Buffer.alloc(8)
  head.write('icns', 0, 'latin1')
  head.writeUInt32BE(body.length + 8, 4)
  return Buffer.concat([head, body])
}

/** The entries of an .icns: [{ type, data }]. */
export function readIcns(buffer) {
  if (buffer.toString('latin1', 0, 4) !== 'icns') throw new Error('not an icns file')
  const total = buffer.readUInt32BE(4)
  const entries = []
  for (let offset = 8; offset + 8 <= total;) {
    const length = buffer.readUInt32BE(offset + 4)
    entries.push({ type: buffer.toString('latin1', offset, offset + 4), data: buffer.subarray(offset + 8, offset + length) })
    offset += length
  }
  return entries
}

export const ICO_SIZES = [16, 24, 32, 48, 64, 128, 256]

/** images: [{ size, png }], each square. */
export function writeIco(images) {
  const header = Buffer.alloc(6)
  header.writeUInt16LE(0, 0)
  header.writeUInt16LE(1, 2)
  header.writeUInt16LE(images.length, 4)
  const directory = Buffer.alloc(16 * images.length)
  let offset = 6 + directory.length
  images.forEach(({ size, png }, i) => {
    const o = i * 16
    directory[o] = size >= 256 ? 0 : size
    directory[o + 1] = size >= 256 ? 0 : size
    directory.writeUInt16LE(1, o + 4)    // planes
    directory.writeUInt16LE(32, o + 6)   // bits per pixel
    directory.writeUInt32LE(png.length, o + 8)
    directory.writeUInt32LE(offset, o + 12)
    offset += png.length
  })
  return Buffer.concat([header, directory, ...images.map((image) => image.png)])
}

/** The entries of an .ico: [{ size, data }]. */
export function readIco(buffer) {
  if (buffer.readUInt16LE(2) !== 1) throw new Error('not an ico file')
  const count = buffer.readUInt16LE(4)
  const entries = []
  for (let i = 0; i < count; i++) {
    const o = 6 + i * 16
    const length = buffer.readUInt32LE(o + 8)
    const offset = buffer.readUInt32LE(o + 12)
    entries.push({ size: buffer[o] || 256, data: buffer.subarray(offset, offset + length) })
  }
  return entries
}
