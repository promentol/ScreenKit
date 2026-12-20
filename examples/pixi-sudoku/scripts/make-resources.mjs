// The icon and splash screen `screenkit build` turns into every platform's set:
//   node scripts/make-resources.mjs   ->   resources/icon.png, icon-foreground.png, splash.png
//
// A Sudoku box in the game's own colours: nine cells on a panel, the focused
// cell gold, some filled in blue. Drawn with the CLI's PNG module, so it needs
// nothing installed.
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { createImage, encodePng, parseColor } from '../../../packages/cli/src/assets/png.js'

const here = dirname(fileURLToPath(import.meta.url))
const out = join(here, '../resources')
mkdirSync(out, { recursive: true })

const C = {
  bg: '#0f1420', panel: '#1a2233', cell: '#24304a', given: '#e8ecf4', entry: '#6cb4ff', focus: '#ffc94d',
}

/** Fill a rounded rectangle, anti-aliased by its distance to the edge. */
function roundRect(image, x, y, w, h, r, color) {
  const [cr, cg, cb] = parseColor(color)
  for (let py = Math.floor(y); py < Math.ceil(y + h); py++) {
    for (let px = Math.floor(x); px < Math.ceil(x + w); px++) {
      // Signed distance from the pixel centre to the rounded rectangle.
      const qx = Math.abs(px + 0.5 - (x + w / 2)) - (w / 2 - r)
      const qy = Math.abs(py + 0.5 - (y + h / 2)) - (h / 2 - r)
      const d = Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r
      const a = Math.max(0, Math.min(1, 0.5 - d))
      if (a <= 0) continue
      const o = (py * image.width + px) * 4
      const da = image.data[o + 3] / 255
      const oa = a + da * (1 - a)
      image.data[o] = Math.round((cr * a + image.data[o] * da * (1 - a)) / oa)
      image.data[o + 1] = Math.round((cg * a + image.data[o + 1] * da * (1 - a)) / oa)
      image.data[o + 2] = Math.round((cb * a + image.data[o + 2] * da * (1 - a)) / oa)
      image.data[o + 3] = Math.round(oa * 255)
    }
  }
}

/** The box: a panel of side `size` at (x, y), and its nine cells. */
function box(image, x, y, size) {
  roundRect(image, x, y, size, size, size * 0.12, C.panel)
  const pad = size * 0.09, gap = size * 0.035
  const cell = (size - 2 * pad - 2 * gap) / 3
  const fills = [C.given, C.cell, C.entry, C.cell, C.focus, C.cell, C.entry, C.cell, C.given]
  fills.forEach((color, i) => {
    const cx = x + pad + (i % 3) * (cell + gap)
    const cy = y + pad + Math.floor(i / 3) * (cell + gap)
    roundRect(image, cx, cy, cell, cell, cell * 0.18, color)
  })
}

// The icon: edge to edge on the background colour; platforms cut their own shapes.
const icon = createImage(1024, 1024, parseColor(C.bg))
box(icon, 152, 152, 720)
writeFileSync(join(out, 'icon.png'), encodePng(icon))

// The adaptive icon's foreground: the box alone, inside the middle 66 of 108.
const foreground = createImage(1024, 1024)
box(foreground, 1024 * (21 / 108), 1024 * (21 / 108), 1024 * (66 / 108))
writeFileSync(join(out, 'icon-foreground.png'), encodePng(foreground))

// The splash: the box in the middle of a 2732 square; each screen keeps its centre.
const splash = createImage(2732, 2732, parseColor(C.bg))
box(splash, (2732 - 560) / 2, (2732 - 560) / 2, 560)
writeFileSync(join(out, 'splash.png'), encodePng(splash))

console.log(`resources -> ${out}`)
