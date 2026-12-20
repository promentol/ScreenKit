// Writes src/levels.json: ten Sudoku puzzles, each with exactly one solution,
// from easy (44 clues) to hard (26). Seeded, so the same levels come out every
// time: `node scripts/make-levels.mjs`.
import { writeFileSync } from 'node:fs'

const CLUES = [44, 42, 40, 38, 36, 34, 32, 30, 28, 26]
const NAMES = ['Warm-up', 'Easy', 'Easy', 'Relaxed', 'Medium', 'Medium', 'Tricky', 'Hard', 'Harder', 'Expert']

function rng(seed) {
  return () => {
    seed = (seed * 1664525 + 1013904223) >>> 0
    return seed / 4294967296
  }
}
function shuffle(a, random) {
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]]
  }
  return a
}
function ok(g, i, v) {
  const r = Math.floor(i / 9), c = i % 9
  for (let k = 0; k < 9; k++) {
    if (g[r * 9 + k] === v || g[k * 9 + c] === v) return false
  }
  const br = r - (r % 3), bc = c - (c % 3)
  for (let y = 0; y < 3; y++) for (let x = 0; x < 3; x++) if (g[(br + y) * 9 + bc + x] === v) return false
  return true
}
function fill(g, random) {
  const i = g.indexOf(0)
  if (i < 0) return true
  for (const v of shuffle([1, 2, 3, 4, 5, 6, 7, 8, 9], random)) {
    if (ok(g, i, v)) {
      g[i] = v
      if (fill(g, random)) return true
      g[i] = 0
    }
  }
  return false
}
// Solutions found, stopping at `limit`.
function count(g, limit) {
  let best = -1, bestOptions = 10
  for (let i = 0; i < 81; i++) {
    if (g[i]) continue
    let n = 0
    for (let v = 1; v <= 9; v++) if (ok(g, i, v)) n++
    if (n < bestOptions) { best = i; bestOptions = n }
    if (n === 0) return 0
  }
  if (best < 0) return 1
  let total = 0
  for (let v = 1; v <= 9 && total < limit; v++) {
    if (ok(g, best, v)) {
      g[best] = v
      total += count(g, limit - total)
      g[best] = 0
    }
  }
  return total
}

const levels = CLUES.map((clues, level) => {
  const random = rng(2026 + level * 7919)
  const solution = new Array(81).fill(0)
  fill(solution, random)
  const puzzle = solution.slice()
  let filled = 81
  for (const i of shuffle([...Array(81).keys()], random)) {
    if (filled <= clues) break
    const keep = puzzle[i]
    puzzle[i] = 0
    if (count(puzzle.slice(), 2) !== 1) puzzle[i] = keep
    else filled--
  }
  return { level: level + 1, name: NAMES[level], clues: filled, puzzle: puzzle.join(''), solution: solution.join('') }
})
writeFileSync(new URL('../src/levels.json', import.meta.url), JSON.stringify(levels, null, 2) + '\n')
for (const l of levels) console.log(`level ${l.level} (${l.name}): ${l.clues} clues`)
