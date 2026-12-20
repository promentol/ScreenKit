// The icon an app gets when it names none: its initial, in a light tile on its
// background colour. Drawn from a 5x7 pixel font, so it needs no font file and
// comes out the same everywhere -- a placeholder that still tells apps apart.

import { createImage, parseColor } from './png.js'

// Each glyph: seven rows of five pixels, '#' set.
const FONT = {
  A: '.###.#...##...#######...##...##...#', B: '####.#...##...#####.#...##...#####.',
  C: '.###.#...##....#....#....#...#.###.', D: '####.#...##...##...##...##...#####.',
  E: '######....#....####.#....#....#####', F: '######....#....####.#....#....#....',
  G: '.###.#...##....#.####...##...#.####', H: '#...##...##...#######...##...##...#',
  I: '.###...#....#....#....#....#...###.', J: '..###...#....#....#....#.#..#..##..',
  K: '#...##..#.#.#..##...#.#..#..#.#...#', L: '#....#....#....#....#....#....#####',
  M: '#...###.###.#.##...##...##...##...#', N: '#...###..##.#.##..###...##...##...#',
  O: '.###.#...##...##...##...##...#.###.', P: '####.#...##...#####.#....#....#....',
  Q: '.###.#...##...##...##.#.##..#..##.#', R: '####.#...##...#####.#.#..#..#.#...#',
  S: '.#####....#.....###.....#....#####.', T: '#####..#....#....#....#....#....#..',
  U: '#...##...##...##...##...##...#.###.', V: '#...##...##...##...##...#.#.#...#..',
  W: '#...##...##...##.#.##.#.###.###...#', X: '#...##...#.#.#...#...#.#.#...##...#',
  Y: '#...##...#.#.#...#....#....#....#..', Z: '#####....#...#...#...#...#....#####',
  0: '.###.#...##..###.#.###..##...#.###.', 1: '..#...##....#....#....#....#...###.',
  2: '.###.#...#....#...#...#...#...#####', 3: '#####...#...#.....#.....##...#.###.',
  4: '...#...##..#.#.#..#.#####...#....#.', 5: '######....####.....#....##...#.###.',
  6: '..##..#...#....####.#...##...#.###.', 7: '#####....#...#...#...#....#....#...',
  8: '.###.#...##...#.###.#...##...#.###.', 9: '.###.#...##...#.####....#...#..##..',
}

/** The first letter or digit of the name, upper case; '?' has no glyph, so 'A'. */
export function initialOf(name) {
  const m = /[a-z0-9]/i.exec(String(name || ''))
  return m ? m[0].toUpperCase() : 'A'
}

/** Light or dark, whichever reads on the colour. */
function contrastOn([r, g, b]) {
  const luminance = 0.2126 * r + 0.7152 * g + 0.0722 * b
  return luminance > 150 ? [20, 24, 36, 255] : [245, 247, 250, 255]
}

/**
 * A size x size icon: the background colour edge to edge (platforms apply their
 * own masks), with the initial in the middle third.
 */
export function defaultIcon(name, background = '#1f2937', size = 1024) {
  const bg = parseColor(background)
  bg[3] = 255
  const image = createImage(size, size, bg)
  const glyph = FONT[initialOf(name)] || FONT.A
  const fg = contrastOn(bg)
  // 5x7 cells, the glyph about 40% of the icon's height.
  const cell = Math.floor((size * 0.4) / 7)
  const left = Math.round((size - cell * 5) / 2)
  const top = Math.round((size - cell * 7) / 2)
  for (let row = 0; row < 7; row++) {
    for (let col = 0; col < 5; col++) {
      if (glyph[row * 5 + col] !== '#') continue
      for (let y = top + row * cell; y < top + (row + 1) * cell; y++) {
        for (let x = left + col * cell; x < left + (col + 1) * cell; x++) {
          const o = (y * size + x) * 4
          image.data[o] = fg[0]; image.data[o + 1] = fg[1]; image.data[o + 2] = fg[2]; image.data[o + 3] = 255
        }
      }
    }
  }
  return image
}
