// Sudoku for the TV, in PixiJS. Everything is driven by the remote: arrows to
// move, OK (Enter) to choose, Back to go back. A keyboard's digits and a
// gamepad work too (a pad's d-pad and A button arrive as arrows and Enter).
//
// Screens: the menu (Play, Levels, Quit), the level list, the board with its
// number picker and side buttons, a pause menu, and the level-complete screen.
// Progress -- which levels are solved, best times -- is kept in localStorage.
import { Application, Assets, BitmapText, Container, Graphics } from 'pixi.js'
import { sound } from '@pixi/sound'
import LEVELS from './levels.json'

const W = 1920
const H = 1080
const FONT = 'Lato-Black'
const C = {
  bg: 0x0f1420, panel: 0x1a2233, panelHi: 0x24304a, line: 0x3a4760, thick: 0x8a98b8,
  text: 0xffffff, dim: 0x8b96ad, given: 0xe8ecf4, entry: 0x6cb4ff, wrong: 0xff5c6c,
  focus: 0xffc94d, same: 0x2b3a5c, peer: 0x1d2840, good: 0x45d483, locked: 0x4a5368,
}

// ---- progress ----------------------------------------------------------------

// Kept in localStorage, which ScreenKit persists on the device (NSUserDefaults
// on Apple TV, the app's private files on Android TV): what is solved, the best
// times, and the game in progress, so Continue picks up after a restart.
const STORE = 'screenkit-sudoku-progress'
const GAME = 'screenkit-sudoku-game'
function read(key, fallback) {
  try {
    return JSON.parse(localStorage.getItem(key)) || fallback
  } catch {
    return fallback
  }
}
function write(key, value) {
  try {
    if (value === null) localStorage.removeItem(key)
    else localStorage.setItem(key, JSON.stringify(value))
  } catch (e) {
    console.warn(`[sudoku] could not save ${key}: ${e && e.message}`)
  }
}
const progress = read(STORE, { solved: {}, best: {} })
const saveProgress = () => write(STORE, progress)
// {level, cells, elapsed, mistakes} of an unfinished game, or null.
const savedGame = () => read(GAME, null)
const unlocked = (n) => n === 1 || !!progress.solved[n - 1] || !!progress.solved[n]
const nextUnplayed = () => (LEVELS.find((l) => !progress.solved[l.level]) || LEVELS[LEVELS.length - 1]).level
const clock = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`

// ---- drawing helpers -----------------------------------------------------------

// Drawn white and coloured by tint alone: a tint multiplies the fill, so a
// coloured fill would darken every later tint.
function text(value, size, color = C.text, anchor = 0.5) {
  const t = new BitmapText({ text: value, style: { fontFamily: FONT, fontSize: size, fill: 0xffffff } })
  t.anchor.set(anchor, 0.5)
  t.tint = color
  return t
}

/// A focusable button: a rounded box with a label, redrawn when focus moves.
function button(label, w, h, size = 44) {
  const c = new Container()
  const box = new Graphics()
  const t = text(label, size)
  t.position.set(w / 2, h / 2)
  c.addChild(box, t)
  c.setFocus = (focused, disabled = false) => {
    box.clear()
      .roundRect(0, 0, w, h, 18)
      .fill(focused ? C.panelHi : C.panel)
      .stroke({ width: focused ? 6 : 2, color: focused ? C.focus : C.line })
    t.tint = disabled ? C.locked : focused ? C.focus : C.text
  }
  c.setLabel = (value) => { t.text = value }
  c.setFocus(false)
  return c
}

// ---- sound -------------------------------------------------------------------

function play(name) {
  if (sound.exists(name)) sound.play(name)
}

// ---- the app ----------------------------------------------------------------

;(async () => {
  const app = new Application()
  await app.init({ background: C.bg, resizeTo: window, antialias: true })
  document.body.appendChild(app.canvas)
  // Textures decode on the main thread: ScreenKit has no Workers.
  Assets.setPreferences({ preferWorkers: false })
  await Assets.load(['/assets/lato-black-msdf.xml'])
  for (const name of ['click', 'chime', 'error', 'win']) {
    sound.add(name, { url: `/assets/${name}.wav`, preload: true })
  }

  // Laid out on a 1920x1080 design, scaled to the screen and centred.
  const root = new Container()
  app.stage.addChild(root)
  function fit() {
    const scale = Math.min(app.screen.width / W, app.screen.height / H)
    root.scale.set(scale)
    root.position.set((app.screen.width - W * scale) / 2, (app.screen.height - H * scale) / 2)
  }
  fit()
  app.renderer.on('resize', fit)

  let screen = null
  function show(next) {
    if (screen) {
      root.removeChild(screen.view)
      screen.view.destroy({ children: true })
    }
    screen = next
    root.addChild(screen.view)
  }

  // Remote keys, one router: the current screen decides what each one does.
  const BACK = new Set(['Escape', 'Backspace', 'GoBack', 'BrowserBack'])
  window.addEventListener('keydown', (e) => {
    if (!screen) return
    let key = e.key
    if (BACK.has(key) || e.keyCode === 8 || e.keyCode === 27) key = 'Back'
    if (key === ' ') key = 'Enter'
    if (screen.key(key, e)) e.preventDefault()
  })
  app.ticker.add(() => screen && screen.tick && screen.tick(app.ticker.deltaMS / 1000))

  // ---- a vertical list of buttons (menu, pause, complete) ----

  function buttonList(parent, labels, y, onChoose, options = {}) {
    const buttons = labels.map((label, i) => {
      const b = button(label, options.width || 560, 110)
      b.position.set(W / 2 - (options.width || 560) / 2, y + i * 140)
      parent.addChild(b)
      return b
    })
    let focus = 0
    const refresh = () => buttons.forEach((b, i) => b.setFocus(i === focus))
    refresh()
    return {
      key(key) {
        if (key === 'ArrowUp' || key === 'ArrowDown') {
          focus = (focus + (key === 'ArrowUp' ? -1 : 1) + buttons.length) % buttons.length
          play('click')
          refresh()
          return true
        }
        if (key === 'Enter') {
          onChoose(focus)
          return true
        }
        return false
      },
    }
  }

  // ---- the menu ----

  function menuScreen() {
    const view = new Container()
    const title = text('SUDOKU', 160, C.focus)
    title.position.set(W / 2, 220)
    const sub = text('for the big screen', 44, C.dim)
    sub.position.set(W / 2, 330)
    view.addChild(title, sub)
    const solved = Object.keys(progress.solved).length
    const status = text(`${solved} of ${LEVELS.length} levels solved`, 36, C.dim)
    status.position.set(W / 2, 1030)
    view.addChild(status)
    const saved = savedGame()
    const labels = [`Play  -  level ${nextUnplayed()}`, 'Levels', 'Quit']
    if (saved) labels.unshift(`Continue  -  level ${saved.level}  (${clock(saved.elapsed)})`)
    const list = buttonList(view, labels, saved ? 410 : 470, (i) => {
      play('chime')
      const choice = labels[i]
      if (choice.startsWith('Continue')) show(gameScreen(saved.level, saved))
      else if (choice.startsWith('Play')) show(gameScreen(nextUnplayed()))
      else if (choice === 'Levels') show(levelsScreen())
      else quit()
    }, { width: 700 })
    return {
      view,
      key(key) {
        if (key === 'Back') {
          quit()
          return true
        }
        return list.key(key)
      },
    }
  }

  function quit() {
    // A ScreenKit host that can leave (Android TV) closes the app; in a browser
    // tab a script cannot close the window, so say goodbye instead.
    window.close()
    const bye = new Container()
    const t = text('Thanks for playing!', 72)
    t.position.set(W / 2, H / 2)
    bye.addChild(t)
    show({ view: bye, key: () => false })
  }

  // ---- the level list ----

  function levelsScreen(selected = nextUnplayed()) {
    const view = new Container()
    const title = text('Choose a level', 84)
    title.position.set(W / 2, 140)
    view.addChild(title)
    const tiles = LEVELS.map((level, i) => {
      const c = new Container()
      const box = new Graphics()
      const n = text(String(level.level), 96)
      n.position.set(150, 110)
      const name = text(level.name, 34, C.dim)
      name.position.set(150, 210)
      const badge = text('', 30, C.good)
      badge.position.set(150, 262)
      c.addChild(box, n, name, badge)
      c.position.set(160 + (i % 5) * 330, 270 + Math.floor(i / 5) * 360)
      c.draw = (focused) => {
        const open = unlocked(level.level)
        box.clear().roundRect(0, 0, 300, 310, 24)
          .fill(focused ? C.panelHi : C.panel)
          .stroke({ width: focused ? 6 : 2, color: focused ? C.focus : C.line })
        n.tint = !open ? C.locked : focused ? C.focus : C.text
        name.tint = open ? C.dim : C.locked
        badge.text = progress.solved[level.level] ? `Solved  ${clock(progress.best[level.level])}`
          : open ? `${level.clues} clues` : 'Locked'
        badge.tint = progress.solved[level.level] ? C.good : open ? C.dim : C.locked
      }
      view.addChild(c)
      return c
    })
    const hint = text('OK to play  -  Back for the menu', 34, C.dim)
    hint.position.set(W / 2, 1020)
    view.addChild(hint)
    let focus = selected - 1
    const refresh = () => tiles.forEach((t, i) => t.draw(i === focus))
    refresh()
    return {
      view,
      key(key) {
        const moves = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -5, ArrowDown: 5 }
        if (key in moves) {
          const next = focus + moves[key]
          if (next >= 0 && next < tiles.length && !(key === 'ArrowLeft' && focus % 5 === 0) &&
              !(key === 'ArrowRight' && focus % 5 === 4)) {
            focus = next
            play('click')
            refresh()
          }
          return true
        }
        if (key === 'Enter') {
          if (unlocked(focus + 1)) {
            play('chime')
            show(gameScreen(focus + 1))
          } else {
            play('error')
          }
          return true
        }
        if (key === 'Back') {
          show(menuScreen())
          return true
        }
        return false
      },
    }
  }

  // ---- the game ----

  function gameScreen(levelNumber, resume = null) {
    const level = LEVELS[levelNumber - 1]
    const givens = [...level.puzzle].map(Number)
    const solution = [...level.solution].map(Number)
    const cells = resume && resume.level === levelNumber ? resume.cells.slice() : givens.slice()
    let mistakes = resume ? resume.mistakes : 0
    let elapsed = resume ? resume.elapsed : 0
    let lastSave = elapsed
    const saveGame = () => {
      lastSave = elapsed
      write(GAME, { level: level.level, cells, elapsed, mistakes })
    }
    let cursor = givens.indexOf(0)
    let area = 'board'       // 'board' | 'side'
    let sideFocus = 0
    let overlay = null       // the picker, pause or complete layer
    let done = false

    const view = new Container()
    const CELL = 104
    const BX = 120
    const BY = (H - CELL * 9) / 2
    const board = new Graphics()
    const highlight = new Graphics()
    const digits = []
    view.addChild(highlight, board)
    for (let i = 0; i < 81; i++) {
      const t = text('', 64)
      t.position.set(BX + (i % 9) * CELL + CELL / 2, BY + Math.floor(i / 9) * CELL + CELL / 2 + 4)
      digits.push(t)
      view.addChild(t)
    }
    // The grid lines, drawn once.
    for (let k = 0; k <= 9; k++) {
      const thick = k % 3 === 0
      const w = thick ? 6 : 2
      const color = thick ? C.thick : C.line
      board.rect(BX + k * CELL - w / 2, BY - 3, w, CELL * 9 + 6).fill(color)
      board.rect(BX - 3, BY + k * CELL - w / 2, CELL * 9 + 6, w).fill(color)
    }

    // The side panel.
    const SX = 1160
    const title = text(`Level ${level.level}`, 84, C.focus, 0)
    title.position.set(SX, 170)
    const name = text(level.name, 44, C.dim, 0)
    name.position.set(SX, 250)
    const timeText = text('0:00', 56, C.text, 0)
    timeText.position.set(SX, 360)
    const mistakeText = text('Mistakes: 0', 44, C.dim, 0)
    mistakeText.position.set(SX, 440)
    const leftText = text('', 44, C.dim, 0)
    leftText.position.set(SX, 510)
    view.addChild(title, name, timeText, mistakeText, leftText)
    const sideLabels = ['Hint', 'Restart', 'Menu']
    const side = sideLabels.map((label, i) => {
      const b = button(label, 400, 100, 40)
      b.position.set(SX, 610 + i * 125)
      view.addChild(b)
      return b
    })
    const help = text('Arrows move  -  OK picks a number  -  digits type one  -  Back pauses', 30, C.dim)
    help.position.set(W / 2, 1050)
    view.addChild(help)

    const conflicts = (i, v) => {
      if (!v) return false
      const r = Math.floor(i / 9), c = i % 9
      for (let k = 0; k < 81; k++) {
        if (k === i || cells[k] !== v) continue
        const kr = Math.floor(k / 9), kc = k % 9
        if (kr === r || kc === c || (Math.floor(kr / 3) === Math.floor(r / 3) && Math.floor(kc / 3) === Math.floor(c / 3))) return true
      }
      return false
    }

    function draw() {
      highlight.clear()
      const cr = Math.floor(cursor / 9), cc = cursor % 9
      const value = cells[cursor]
      for (let i = 0; i < 81; i++) {
        const r = Math.floor(i / 9), c = i % 9
        const peer = r === cr || c === cc || (Math.floor(r / 3) === Math.floor(cr / 3) && Math.floor(c / 3) === Math.floor(cc / 3))
        const same = value && cells[i] === value
        if (area === 'board' && (same || peer)) {
          highlight.rect(BX + c * CELL, BY + r * CELL, CELL, CELL).fill(same ? C.same : C.peer)
        }
        const d = digits[i]
        d.text = cells[i] ? String(cells[i]) : ''
        d.tint = givens[i] ? C.given : conflicts(i, cells[i]) || (cells[i] && cells[i] !== solution[i]) ? C.wrong : C.entry
      }
      if (area === 'board') {
        highlight.rect(BX + cc * CELL + 4, BY + cr * CELL + 4, CELL - 8, CELL - 8).stroke({ width: 6, color: C.focus })
      }
      side.forEach((b, i) => b.setFocus(area === 'side' && i === sideFocus))
      mistakeText.text = `Mistakes: ${mistakes}`
      leftText.text = `Cells left: ${cells.filter((v) => !v).length}`
    }

    function place(value) {
      if (done || givens[cursor]) {
        play('error')
        return
      }
      cells[cursor] = value
      if (value && value !== solution[cursor]) {
        mistakes++
        play('error')
      } else {
        play(value ? 'chime' : 'click')
      }
      draw()
      if (cells.every((v, i) => v === solution[i])) complete()
      else saveGame()
    }

    function complete() {
      done = true
      play('win')
      write(GAME, null)
      progress.solved[level.level] = true
      if (!progress.best[level.level] || elapsed < progress.best[level.level]) progress.best[level.level] = elapsed
      saveProgress()
      const last = level.level === LEVELS.length
      overlay = modal('Level complete!', `${clock(elapsed)}  -  ${mistakes} mistake${mistakes === 1 ? '' : 's'}`,
        last ? ['Levels', 'Menu'] : ['Next level', 'Levels', 'Menu'], (choice) => {
          if (choice === 'Next level') show(gameScreen(level.level + 1))
          else if (choice === 'Levels') show(levelsScreen(level.level))
          else show(menuScreen())
        })
    }

    function pause() {
      saveGame()
      overlay = modal('Paused', `Level ${level.level}  -  ${clock(elapsed)}`, ['Resume', 'Restart', 'Levels', 'Quit to menu'],
        (choice) => {
          if (choice === 'Resume') closeOverlay()
          else if (choice === 'Restart') {
            write(GAME, null)
            show(gameScreen(level.level))
          }
          else if (choice === 'Levels') show(levelsScreen(level.level))
          else show(menuScreen())
        }, () => closeOverlay())
    }

    function closeOverlay() {
      if (!overlay) return
      view.removeChild(overlay.view)
      overlay.view.destroy({ children: true })
      overlay = null
      draw()
    }

    // A dimmed layer over the board with a title, a line and a button list.
    function modal(heading, line, labels, onChoose, onBack) {
      const layer = new Container()
      const dim = new Graphics().rect(0, 0, W, H).fill({ color: 0x000000, alpha: 0.72 })
      const card = new Graphics().roundRect(W / 2 - 420, 140, 840, 270 + labels.length * 140, 32)
        .fill(C.panel).stroke({ width: 3, color: C.line })
      const h = text(heading, 84, C.focus)
      h.position.set(W / 2, 230)
      const l = text(line, 40, C.dim)
      l.position.set(W / 2, 310)
      layer.addChild(dim, card, h, l)
      const list = buttonList(layer, labels, 390, (i) => { play('chime'); onChoose(labels[i]) })
      view.addChild(layer)
      return {
        view: layer,
        key(key) {
          if (key === 'Back' && onBack) {
            onBack()
            return true
          }
          return list.key(key)
        },
      }
    }

    // The number picker: 1-9 and erase, in a 4-row pad beside the cell.
    function picker() {
      const layer = new Container()
      // In the side panel, level with the cell's row where it fits: always
      // beside the board, never over the cell being filled.
      const P = 120
      const cr = Math.floor(cursor / 9)
      const px = SX + 20
      const py = Math.max(60, Math.min(BY + cr * CELL - P, H - P * 4 - 80))
      const back = new Graphics().roundRect(px - 20, py - 20, P * 3 + 40, P * 4 + 40, 24)
        .fill(C.panel).stroke({ width: 4, color: C.focus })
      layer.addChild(back)
      const keys = [1, 2, 3, 4, 5, 6, 7, 8, 9, 0]
      const boxes = keys.map((v, i) => {
        const g = new Graphics()
        const t = text(v ? String(v) : 'Clear', v ? 64 : 36)
        const x = px + (i < 9 ? (i % 3) * P : 0), y = py + Math.floor(i / 3) * P
        t.position.set(x + (i < 9 ? P / 2 : (P * 3) / 2), y + P / 2 + 3)
        layer.addChild(g, t)
        return { g, t, x, y, w: i < 9 ? P : P * 3 }
      })
      let focus = cells[cursor] ? cells[cursor] - 1 : 0
      const refresh = () => boxes.forEach((b, i) => {
        b.g.clear().roundRect(b.x + 6, b.y + 6, b.w - 12, P - 12, 14)
          .fill(i === focus ? C.panelHi : C.bg).stroke({ width: i === focus ? 5 : 1, color: i === focus ? C.focus : C.line })
        b.t.tint = i === focus ? C.focus : C.text
      })
      refresh()
      view.addChild(layer)
      return {
        view: layer,
        key(key) {
          if (key === 'Back') {
            closeOverlay()
            return true
          }
          if (key === 'Enter') {
            const v = keys[focus]
            closeOverlay()
            place(v)
            return true
          }
          let next = focus
          if (focus === 9) {
            if (key === 'ArrowUp') next = 7
          } else if (key === 'ArrowLeft' && focus % 3 > 0) next = focus - 1
          else if (key === 'ArrowRight' && focus % 3 < 2) next = focus + 1
          else if (key === 'ArrowUp' && focus >= 3) next = focus - 3
          else if (key === 'ArrowDown') next = focus + 3 > 8 ? 9 : focus + 3
          if (next !== focus) {
            focus = next
            play('click')
            refresh()
          }
          return key.startsWith('Arrow')
        },
      }
    }

    function moveBoard(key) {
      const r = Math.floor(cursor / 9), c = cursor % 9
      if (key === 'ArrowRight' && c === 8) {
        area = 'side'
        sideFocus = Math.min(2, Math.floor(r / 3))
      } else if (key === 'ArrowLeft') cursor = r * 9 + Math.max(0, c - 1)
      else if (key === 'ArrowRight') cursor = r * 9 + c + 1
      else if (key === 'ArrowUp') cursor = Math.max(0, r - 1) * 9 + c
      else if (key === 'ArrowDown') cursor = Math.min(8, r + 1) * 9 + c
      play('click')
      draw()
    }

    function sideAction() {
      const label = sideLabels[sideFocus]
      if (label === 'Hint') {
        // Fill the cell under the cursor, or the first empty or wrong one.
        let i = cursor
        if (givens[i] || cells[i] === solution[i]) i = cells.findIndex((v, k) => v !== solution[k])
        if (i < 0) return
        cursor = i
        area = 'board'
        place(solution[i])
      } else if (label === 'Restart') {
        write(GAME, null)
        show(gameScreen(level.level))
      } else {
        show(menuScreen())
      }
    }

    draw()
    return {
      view,
      tick(dt) {
        if (!done && !overlay) {
          elapsed += dt
          timeText.text = clock(elapsed)
          // The clock too, every ten seconds, so Continue resumes near where it left.
          if (elapsed - lastSave >= 10) saveGame()
        }
      },
      key(key) {
        if (overlay) return overlay.key(key)
        if (key === 'Back') {
          pause()
          return true
        }
        if (area === 'side') {
          if (key === 'ArrowLeft') {
            area = 'board'
            play('click')
            draw()
          } else if (key === 'ArrowUp' || key === 'ArrowDown') {
            sideFocus = Math.max(0, Math.min(2, sideFocus + (key === 'ArrowUp' ? -1 : 1)))
            play('click')
            draw()
          } else if (key === 'Enter') {
            play('chime')
            sideAction()
          }
          return true
        }
        if (key.startsWith('Arrow')) {
          moveBoard(key)
          return true
        }
        if (key === 'Enter') {
          if (givens[cursor]) play('error')
          else overlay = picker()
          return true
        }
        if (/^[1-9]$/.test(key)) {
          place(Number(key))
          return true
        }
        if (key === '0' || key === 'Delete') {
          place(0)
          return true
        }
        return false
      },
    }
  }

  show(menuScreen())
  console.log(`[sudoku] ready: ${LEVELS.length} levels, ${Object.keys(progress.solved).length} solved`)
  // Demo mode, only in a build that asks for it (src/autoplay.js).
  if (import.meta.env.VITE_SUDOKU_AUTOPLAY) {
    const { autoplay } = await import('./autoplay.js')
    setTimeout(() => autoplay(import.meta.env.VITE_SUDOKU_AUTOPLAY), 800)
  }
})()
