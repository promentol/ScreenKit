// A demo/attract mode, built in only when VITE_SUDOKU_AUTOPLAY names a script:
// it presses the remote's keys itself, the way a viewer would, so every screen
// can be shown (and screenshotted) without anyone holding a remote.
//
//   VITE_SUDOKU_AUTOPLAY=levels   the level list
//   VITE_SUDOKU_AUTOPLAY=picker   level 1, the number picker open on a cell
//   VITE_SUDOKU_AUTOPLAY=pause    level 1, paused
//   VITE_SUDOKU_AUTOPLAY=solve    level 1, solved by typing, to the win screen
import LEVELS from './levels.json'

function press(key) {
  window.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }))
}

// The arrows from cell `from` to cell `to`.
function path(from, to) {
  const keys = []
  const dr = Math.floor(to / 9) - Math.floor(from / 9), dc = (to % 9) - (from % 9)
  for (let i = 0; i < Math.abs(dr); i++) keys.push(dr > 0 ? 'ArrowDown' : 'ArrowUp')
  for (let i = 0; i < Math.abs(dc); i++) keys.push(dc > 0 ? 'ArrowRight' : 'ArrowLeft')
  return keys
}

export function autoplay(script) {
  const level = LEVELS[0]
  const empties = [...level.puzzle].map((v, i) => (v === '0' ? i : -1)).filter((i) => i >= 0)
  const play = ['Enter']  // the menu's first button: Play, level 1
  const keys = {
    levels: ['ArrowDown', 'Enter', 'ArrowRight', 'ArrowDown'],
    picker: [...play, ...path(empties[0], empties[3]), 'Enter', 'ArrowRight', 'ArrowDown'],
    pause: [...play, '7', 'ArrowDown', 'Back'],
    solve: (() => {
      const out = [...play]
      let at = empties[0]
      for (const i of empties) {
        out.push(...path(at, i), level.solution[i])
        at = i
      }
      return out
    })(),
  }[script] || []
  let n = 0
  const timer = setInterval(() => {
    if (n >= keys.length) return clearInterval(timer)
    press(keys[n++])
  }, script === 'solve' ? 12 : 250)
  console.log(`[sudoku] autoplay "${script}": ${keys.length} keys`)
}
