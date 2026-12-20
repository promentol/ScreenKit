// Writes the examples' sounds as 16-bit mono WAV, synthesized here so no
// third-party audio is committed:
//
//   node tools/sounds/make-sounds.mjs <dir> [chime] [music]
//
//   chime.wav  0.6 s, two bell-like tones (E6 then B6) with a quick decay
//   music.wav  4 s, a looping eight-note arpeggio over a soft bass
//   click.wav  a short soft tick, for moving a focus
//   error.wav  a low two-note buzz
//   win.wav    a rising four-note fanfare
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const RATE = 22050

function wav(samples) {
  const data = Buffer.alloc(samples.length * 2)
  samples.forEach((v, i) => data.writeInt16LE(Math.round(Math.max(-1, Math.min(1, v)) * 32767), i * 2))
  const h = Buffer.alloc(44)
  h.write('RIFF', 0); h.writeUInt32LE(36 + data.length, 4); h.write('WAVEfmt ', 8)
  h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22)
  h.writeUInt32LE(RATE, 24); h.writeUInt32LE(RATE * 2, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34)
  h.write('data', 36); h.writeUInt32LE(data.length, 40)
  return Buffer.concat([h, data])
}

function bell(out, start, freq, seconds, gain) {
  const n = Math.round(seconds * RATE)
  for (let i = 0; i < n && start + i < out.length; i++) {
    const t = i / RATE
    const env = Math.min(1, i / 40) * Math.exp(-t * 6)
    out[start + i] += gain * env * (Math.sin(2 * Math.PI * freq * t) + 0.3 * Math.sin(2 * Math.PI * freq * 2 * t))
  }
}

function chime() {
  const out = new Float64Array(Math.round(0.6 * RATE))
  bell(out, 0, 1318.5, 0.5, 0.35)
  bell(out, Math.round(0.12 * RATE), 1975.5, 0.45, 0.3)
  return out
}

function click() {
  const out = new Float64Array(Math.round(0.05 * RATE))
  for (let i = 0; i < out.length; i++) {
    const t = i / RATE
    out[i] = 0.25 * Math.exp(-t * 90) * Math.sin(2 * Math.PI * 2200 * t)
  }
  return out
}

function error() {
  const out = new Float64Array(Math.round(0.35 * RATE))
  for (let i = 0; i < out.length; i++) {
    const t = i / RATE
    const f = t < 0.15 ? 220 : 165
    const env = Math.min(1, i / 60) * Math.exp(-t * 5)
    out[i] = 0.3 * env * Math.sign(Math.sin(2 * Math.PI * f * t)) * 0.6
  }
  return out
}

function win() {
  const out = new Float64Array(Math.round(1.4 * RATE))
  ;[523.3, 659.3, 784.0, 1046.5].forEach((f, k) => bell(out, Math.round(k * 0.16 * RATE), f, k === 3 ? 0.9 : 0.4, 0.3))
  return out
}

function music() {
  const out = new Float64Array(4 * RATE)
  const notes = [261.6, 329.6, 392.0, 523.3, 392.0, 329.6, 293.7, 349.2]  // C E G C' G E D F
  notes.forEach((f, k) => bell(out, Math.round(k * 0.5 * RATE), f, 0.5, 0.3))
  for (let i = 0; i < out.length; i++) {
    const bass = i < 2 * RATE ? 130.8 : 146.8
    out[i] += 0.12 * Math.sin(2 * Math.PI * bass * i / RATE)
  }
  return out
}

const [dir, ...which] = process.argv.slice(2)
if (!dir) {
  console.error('usage: node tools/sounds/make-sounds.mjs <dir> [chime] [music]')
  process.exit(64)
}
mkdirSync(dir, { recursive: true })
const make = { chime, music, click, error, win }
for (const name of which.length ? which : ['chime', 'music']) {
  writeFileSync(join(dir, `${name}.wav`), wav(make[name]()))
  console.log(`wrote ${join(dir, name + '.wav')}`)
}
