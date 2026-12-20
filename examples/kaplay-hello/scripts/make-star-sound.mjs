// Writes public/star.wav: 0.18 s of a rising sine chirp, 22050 Hz mono 16-bit,
// with a quick fade-out. Run with `node scripts/make-star-sound.mjs`.
import { writeFileSync } from 'node:fs'

const rate = 22050
const frames = Math.round(rate * 0.18)
const data = Buffer.alloc(frames * 2)
let phase = 0
for (let i = 0; i < frames; i++) {
  const t = i / frames
  const freq = 660 + 660 * t
  phase += (2 * Math.PI * freq) / rate
  const envelope = Math.min(1, i / 200) * (1 - t) ** 2
  data.writeInt16LE(Math.round(Math.sin(phase) * envelope * 0.6 * 32767), i * 2)
}
const header = Buffer.alloc(44)
header.write('RIFF', 0)
header.writeUInt32LE(36 + data.length, 4)
header.write('WAVE', 8)
header.write('fmt ', 12)
header.writeUInt32LE(16, 16)
header.writeUInt16LE(1, 20) // PCM
header.writeUInt16LE(1, 22) // mono
header.writeUInt32LE(rate, 24)
header.writeUInt32LE(rate * 2, 28)
header.writeUInt16LE(2, 32)
header.writeUInt16LE(16, 34)
header.write('data', 36)
header.writeUInt32LE(data.length, 40)
writeFileSync(new URL('../public/star.wav', import.meta.url), Buffer.concat([header, data]))
