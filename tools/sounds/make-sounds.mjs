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
//   place.wav  a soft pluck, for setting a number down
//   erase.wav  a short falling blip
//   hint.wav   a quick high sparkle
//   unit.wav   a bright three-note arpeggio, for completing a row, column or box
//   back.wav   a soft low blip, for going back
//   calm.wav   8 s of quiet background music that loops cleanly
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

function tone(out, start, seconds, f0, f1, gain, decay) {
  const n = Math.round(seconds * RATE)
  let phase = 0
  for (let i = 0; i < n && start + i < out.length; i++) {
    const t = i / RATE
    const f = f0 + (f1 - f0) * (i / n)
    phase += (2 * Math.PI * f) / RATE
    out[start + i] += gain * Math.min(1, i / 30) * Math.exp(-t * decay) * Math.sin(phase)
  }
}

function place() {
  const out = new Float64Array(Math.round(0.18 * RATE))
  tone(out, 0, 0.18, 880, 860, 0.3, 22)
  tone(out, 0, 0.18, 1760, 1720, 0.08, 30)
  return out
}

function erase() {
  const out = new Float64Array(Math.round(0.14 * RATE))
  tone(out, 0, 0.14, 700, 300, 0.25, 18)
  return out
}

function hint() {
  const out = new Float64Array(Math.round(0.5 * RATE))
  ;[1568, 2093, 2637, 3136].forEach((f, k) => bell(out, Math.round(k * 0.05 * RATE), f, 0.3, 0.12))
  return out
}

function unit() {
  const out = new Float64Array(Math.round(0.6 * RATE))
  ;[659.3, 784.0, 987.8].forEach((f, k) => bell(out, Math.round(k * 0.07 * RATE), f, 0.45, 0.25))
  return out
}

function back() {
  const out = new Float64Array(Math.round(0.12 * RATE))
  tone(out, 0, 0.12, 420, 330, 0.25, 25)
  return out
}

// Eight bars of soft pads over a slow bass, faded at the seams so it loops.
function calm() {
  const seconds = 8
  const out = new Float64Array(seconds * RATE)
  const chords = [[261.6, 329.6, 392.0], [220.0, 261.6, 329.6], [174.6, 220.0, 261.6], [196.0, 246.9, 293.7]]
  chords.forEach((chord, k) => {
    const start = k * 2 * RATE
    for (let i = 0; i < 2 * RATE; i++) {
      const t = i / RATE
      const env = Math.min(1, t / 0.4) * Math.min(1, (2 - t) / 0.4)
      let v = 0
      for (const f of chord) v += Math.sin(2 * Math.PI * f * t) + 0.25 * Math.sin(2 * Math.PI * f * 2 * t)
      v += 0.8 * Math.sin(2 * Math.PI * (chord[0] / 2) * t)
      out[start + i] += 0.05 * env * v
    }
  })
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
const make = { chime, music, click, error, win, place, erase, hint, unit, back, calm }
for (const name of which.length ? which : ['chime', 'music']) {
  writeFileSync(join(dir, `${name}.wav`), wav(make[name]()))
  console.log(`wrote ${join(dir, name + '.wav')}`)
}
