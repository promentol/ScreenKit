// Sudoku for the TV and handhelds, in PixiJS. Driven by a remote or a pad:
// arrows (d-pad) to move, OK (Enter / A) to choose, Back (Escape / B) to go
// back. A keyboard's digits work too.
//
// Screens: the menu (Continue, Play, Levels, Sound, Music, Quit), the level
// list, the board with its number picker and side buttons, a pause menu and the
// level-complete screen. Progress, the game in progress and the settings are
// kept in localStorage, which ScreenKit persists on the device.
//
// The layout follows the screen's shape rather than letterboxing one design:
//   wide     16:9 and 16:10 TVs, Steam Deck   board left, panel right
//   narrow   4:3 and 5:4 handhelds            the same, the panel narrower
//   compact  square handhelds (720x720)       board on top, panel below
// Everything is laid out in design units 1080 high, `W` wide by the screen's
// aspect, then scaled to the screen.
import { Application, Assets, BitmapText, Container, Graphics } from 'pixi.js'
import { sound } from '@pixi/sound'
import LEVELS from './levels.json'

const H = 1080
const FONT = 'Lato-Black'
const C = {
  bg: 0x0f1420, panel: 0x1a2233, panelHi: 0x24304a, line: 0x3a4760, thick: 0x8a98b8,
  text: 0xffffff, dim: 0x8b96ad, given: 0xe8ecf4, entry: 0x6cb4ff, wrong: 0xff5c6c,
  focus: 0xffc94d, same: 0x2b3a5c, peer: 0x1d2840, good: 0x45d483, locked: 0x4a5368,
}

// ---- storage -----------------------------------------------------------------

const STORE = 'screenkit-sudoku-progress'
const GAME = 'screenkit-sudoku-game'
const SETTINGS = 'screenkit-sudoku-settings'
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
const settings = Object.assign({ sound: true, music: true }, read(SETTINGS, {}))
const saveSettings = () => write(SETTINGS, settings)
// {level, cells, elapsed, mistakes} of an unfinished game, or null.
const savedGame = () => read(GAME, null)
const unlocked = (n) => n === 1 || !!progress.solved[n - 1] || !!progress.solved[n]
const nextUnplayed = () => (LEVELS.find((l) => !progress.solved[l.level]) || LEVELS[LEVELS.length - 1]).level
const clock = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`

// ---- sound -------------------------------------------------------------------

const EFFECTS = ['click', 'chime', 'place', 'erase', 'error', 'hint', 'unit', 'back', 'win']
function play(name) {
  if (settings.sound && sound.exists(name)) sound.play(name, { volume: name === 'click' ? 0.6 : 1 })
}
function music(on) {
  if (!sound.exists('calm')) return
  if (on && !sound.find('calm').isPlaying) sound.play('calm', { loop: true, volume: 0.35 })
  if (!on) sound.stop('calm')
}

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
  c.setFocus = (focused) => {
    box.clear()
      .roundRect(0, 0, w, h, Math.min(18, h / 4))
      .fill(focused ? C.panelHi : C.panel)
      .stroke({ width: focused ? 6 : 2, color: focused ? C.focus : C.line })
    t.tint = focused ? C.focus : C.text
  }
  c.setLabel = (value) => { t.text = value }
  c.setFocus(false)
  return c
}

// ---- layout ------------------------------------------------------------------

function layoutFor(width, height) {
  const W = Math.round(Math.max(1080, Math.min(1920, (H * width) / height)))
  return { W, mode: W >= 1600 ? 'wide' : W >= 1300 ? 'narrow' : 'compact' }
}

// ---- the app ----------------------------------------------------------------

;(async () => {
  const app = new Application()
  await app.init({ background: C.bg, resizeTo: window, antialias: true })
  document.body.appendChild(app.canvas)
  // Textures decode on the main thread: ScreenKit has no Workers.
  Assets.setPreferences({ preferWorkers: false })
  await Assets.load(['/assets/lato-black-msdf.xml'])
  for (const name of EFFECTS) sound.add(name, { url: `/assets/${name}.wav`, preload: true })
  sound.add('calm', { url: '/assets/calm.wav', preload: true, loaded: () => music(settings.music) })

  let L = layoutFor(app.screen.width, app.screen.height)
  const root = new Container()
  app.stage.addChild(root)
  function fit() {
    const scale = Math.min(app.screen.width / L.W, app.screen.height / H)
    root.scale.set(scale)
    root.position.set((app.screen.width - L.W * scale) / 2, (app.screen.height - H * scale) / 2)
  }
  fit()
  app.renderer.on('resize', () => {
    const next = layoutFor(app.screen.width, app.screen.height)
    const changed = next.W !== L.W
    L = next
    fit()
    // A different shape lays the screen out again, keeping its state.
    if (changed && screen && screen.rebuild) show(screen.rebuild())
  })

  let screen = null
  function show(next) {
    if (screen) {
      root.removeChild(screen.view)
      screen.view.destroy({ children: true })
    }
    screen = next
    root.addChild(screen.view)
  }

  // Remote and pad keys, one router: the current screen decides what each does.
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
    const w = Math.min(options.width || 560, L.W - 120)
    const h = options.height || 110
    const gap = options.gap || 30
    const buttons = labels.map((label, i) => {
      const b = button(label, w, h, options.size || 44)
      b.position.set(L.W / 2 - w / 2, y + i * (h + gap))
      parent.addChild(b)
      return b
    })
    let focus = 0
    const refresh = () => buttons.forEach((b, i) => b.setFocus(i === focus))
    refresh()
    return {
      buttons,
      key(key) {
        if (key === 'ArrowUp' || key === 'ArrowDown') {
          focus = (focus + (key === 'ArrowUp' ? -1 : 1) + buttons.length) % buttons.length
          play('click')
          refresh()
          return true
        }
        if (key === 'Enter') {
          onChoose(focus, buttons[focus])
          return true
        }
        return false
      },
    }
  }

  // ---- the menu ----

  function menuScreen() {
    const view = new Container()
    const title = text('SUDOKU', 150, C.focus)
    title.position.set(L.W / 2, 150)
    const sub = text('for the big screen', 42, C.dim)
    sub.position.set(L.W / 2, 245)
    view.addChild(title, sub)
    const solved = Object.keys(progress.solved).length
    const status = text(`${solved} of ${LEVELS.length} levels solved`, 34, C.dim)
    status.position.set(L.W / 2, 1045)
    view.addChild(status)

    const saved = savedGame()
    const onOff = (v) => (v ? 'On' : 'Off')
    const labels = [`Play  -  level ${nextUnplayed()}`, 'Levels', `Sound: ${onOff(settings.sound)}`,
                    `Music: ${onOff(settings.music)}`, 'Quit']
    if (saved) labels.unshift(`Continue  -  level ${saved.level}  (${clock(saved.elapsed)})`)
    const list = buttonList(view, labels, saved ? 315 : 355, (i, b) => {
      const choice = labels[i]
      if (choice.startsWith('Sound')) {
        settings.sound = !settings.sound
        saveSettings()
        labels[i] = `Sound: ${onOff(settings.sound)}`
        b.setLabel(labels[i])
        play('chime')
        return
      }
      if (choice.startsWith('Music')) {
        settings.music = !settings.music
        saveSettings()
        music(settings.music)
        labels[i] = `Music: ${onOff(settings.music)}`
        b.setLabel(labels[i])
        play('chime')
        return
      }
      play('chime')
      if (choice.startsWith('Continue')) show(gameScreen(saved.level, saved))
      else if (choice.startsWith('Play')) show(gameScreen(nextUnplayed()))
      else if (choice === 'Levels') show(levelsScreen())
      else quit()
    }, { width: 720, height: 96, gap: 20, size: 40 })
    return {
      view,
      rebuild: () => menuScreen(),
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
    // A ScreenKit host that can leave (Android TV, a handheld's launcher) closes
    // the app; a desktop window or a browser tab cannot be closed by a script.
    music(false)
    window.close()
    const bye = new Container()
    const t = text('Thanks for playing!', 72)
    t.position.set(L.W / 2, H / 2)
    bye.addChild(t)
    show({ view: bye, key: () => false })
  }

  // ---- the level list ----

  function levelsScreen(selected = nextUnplayed()) {
    const view = new Container()
    const title = text('Choose a level', 80)
    title.position.set(L.W / 2, 110)
    view.addChild(title)
    // As many columns as the screen is wide for: 5 on a TV, 4 at 4:3, 3 square.
    const cols = L.W >= 1600 ? 5 : L.W >= 1300 ? 4 : 3
    const rows = Math.ceil(LEVELS.length / cols)
    const gap = 26
    const tileW = Math.min(300, (L.W - 120 - (cols - 1) * gap) / cols)
    const tileH = Math.min(310, (H - 200 - 90 - (rows - 1) * gap) / rows)
    const left = (L.W - (cols * tileW + (cols - 1) * gap)) / 2
    const k = tileH / 310
    const tiles = LEVELS.map((level, i) => {
      const c = new Container()
      const box = new Graphics()
      const n = text(String(level.level), Math.round(96 * Math.max(k, 0.6)))
      n.position.set(tileW / 2, tileH * 0.36)
      const name = text(level.name, Math.round(34 * Math.max(k, 0.75)), C.dim)
      name.position.set(tileW / 2, tileH * 0.68)
      const badge = text('', Math.round(30 * Math.max(k, 0.75)), C.good)
      badge.position.set(tileW / 2, tileH * 0.85)
      c.addChild(box, n, name, badge)
      c.position.set(left + (i % cols) * (tileW + gap), 200 + Math.floor(i / cols) * (tileH + gap))
      c.draw = (focused) => {
        const open = unlocked(level.level)
        box.clear().roundRect(0, 0, tileW, tileH, 22)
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
    const hint = text('OK to play  -  Back for the menu', 32, C.dim)
    hint.position.set(L.W / 2, 1040)
    view.addChild(hint)
    let focus = selected - 1
    const refresh = () => tiles.forEach((t, i) => t.draw(i === focus))
    refresh()
    return {
      view,
      rebuild: () => levelsScreen(focus + 1),
      key(key) {
        const moves = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -cols, ArrowDown: cols }
        if (key in moves) {
          const next = focus + moves[key]
          if (next >= 0 && next < tiles.length && !(key === 'ArrowLeft' && focus % cols === 0) &&
              !(key === 'ArrowRight' && focus % cols === cols - 1)) {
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
          play('back')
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
    let cursor = Math.max(0, cells.findIndex((v) => !v))
    let area = 'board'       // 'board' | 'side'
    let sideFocus = 0
    let overlay = null       // the picker, pause or complete layer
    let done = false
    const saveGame = () => {
      lastSave = elapsed
      write(GAME, { level: level.level, cells, elapsed, mistakes })
    }

    // Geometry for this screen shape.
    const compact = L.mode === 'compact'
    const CELL = compact ? 84 : 104
    const BOARD = CELL * 9
    const BX = compact ? (L.W - BOARD) / 2 : Math.max(50, (L.W - (BOARD + 80 + 420)) / 2)
    const BY = compact ? 36 : (H - BOARD) / 2
    const SX = BX + BOARD + 70                                  // side panel, beside the board
    const SW = compact ? 0 : Math.min(420, L.W - SX - 40)

    const view = new Container()
    const board = new Graphics()
    const highlight = new Graphics()
    const digits = []
    view.addChild(highlight, board)
    for (let i = 0; i < 81; i++) {
      const t = text('', Math.round(CELL * 0.62))
      t.position.set(BX + (i % 9) * CELL + CELL / 2, BY + Math.floor(i / 9) * CELL + CELL / 2 + 3)
      digits.push(t)
      view.addChild(t)
    }
    for (let k = 0; k <= 9; k++) {
      const thick = k % 3 === 0
      const w = thick ? 6 : 2
      const color = thick ? C.thick : C.line
      board.rect(BX + k * CELL - w / 2, BY - 3, w, BOARD + 6).fill(color)
      board.rect(BX - 3, BY + k * CELL - w / 2, BOARD + 6, w).fill(color)
    }

    // The panel: beside the board, or a row beneath it on a square screen.
    const sideLabels = ['Hint', 'Restart', 'Menu']
    let side, timeText, mistakeText, leftText
    if (compact) {
      const infoY = BY + BOARD + 44
      const info = text(`Level ${level.level}  -  ${level.name}`, 34, C.focus, 0)
      info.position.set(BX, infoY)
      timeText = text('0:00', 34, C.text, 1)
      timeText.position.set(BX + BOARD, infoY)
      mistakeText = text('', 28, C.dim, 0)
      mistakeText.position.set(BX, infoY + 42)
      leftText = text('', 28, C.dim, 1)
      leftText.position.set(BX + BOARD, infoY + 42)
      view.addChild(info, timeText, mistakeText, leftText)
      const bw = (BOARD - 2 * 24) / 3
      side = sideLabels.map((label, i) => {
        const b = button(label, bw, 74, 34)
        b.position.set(BX + i * (bw + 24), H - 74 - 24)
        view.addChild(b)
        return b
      })
    } else {
      const big = SW >= 380
      const title = text(`Level ${level.level}`, big ? 80 : 64, C.focus, 0)
      title.position.set(SX, BY + 60)
      const name = text(level.name, big ? 42 : 36, C.dim, 0)
      name.position.set(SX, BY + 135)
      timeText = text('0:00', big ? 54 : 46, C.text, 0)
      timeText.position.set(SX, BY + 235)
      mistakeText = text('', big ? 40 : 34, C.dim, 0)
      mistakeText.position.set(SX, BY + 310)
      leftText = text('', big ? 40 : 34, C.dim, 0)
      leftText.position.set(SX, BY + 370)
      view.addChild(title, name, timeText, mistakeText, leftText)
      side = sideLabels.map((label, i) => {
        const b = button(label, SW, 96, 40)
        b.position.set(SX, BY + BOARD - 3 * 96 - 2 * 24 + i * 120)
        view.addChild(b)
        return b
      })
      const help = text('Arrows move  -  OK picks a number  -  Back pauses', 28, C.dim)
      help.position.set(L.W / 2, H - 22)
      view.addChild(help)
    }
    // Leaving the board toward the panel: right from the last column, or down
    // from the last row when the panel is beneath it.
    const toSide = compact ? 'ArrowDown' : 'ArrowRight'
    const fromSide = compact ? 'ArrowUp' : 'ArrowLeft'
    const sideStep = compact ? ['ArrowLeft', 'ArrowRight'] : ['ArrowUp', 'ArrowDown']

    const unitOf = (i) => {
      const r = Math.floor(i / 9), c = i % 9
      return { r, c, b: Math.floor(r / 3) * 3 + Math.floor(c / 3) }
    }
    const conflicts = (i, v) => {
      if (!v) return false
      const a = unitOf(i)
      for (let k = 0; k < 81; k++) {
        if (k === i || cells[k] !== v) continue
        const b = unitOf(k)
        if (b.r === a.r || b.c === a.c || b.b === a.b) return true
      }
      return false
    }
    // Is every cell of this row, column or box right?
    const unitDone = (kind, n) => {
      for (let k = 0; k < 81; k++) if (unitOf(k)[kind] === n && cells[k] !== solution[k]) return false
      return true
    }

    function draw() {
      highlight.clear()
      const cur = unitOf(cursor)
      const value = cells[cursor]
      for (let i = 0; i < 81; i++) {
        const u = unitOf(i)
        const peer = u.r === cur.r || u.c === cur.c || u.b === cur.b
        const same = value && cells[i] === value
        if (area === 'board' && (same || peer)) {
          highlight.rect(BX + u.c * CELL, BY + u.r * CELL, CELL, CELL).fill(same ? C.same : C.peer)
        }
        const d = digits[i]
        d.text = cells[i] ? String(cells[i]) : ''
        d.tint = givens[i] ? C.given : conflicts(i, cells[i]) || (cells[i] && cells[i] !== solution[i]) ? C.wrong : C.entry
      }
      if (area === 'board') {
        highlight.rect(BX + cur.c * CELL + 4, BY + cur.r * CELL + 4, CELL - 8, CELL - 8).stroke({ width: 6, color: C.focus })
      }
      side.forEach((b, i) => b.setFocus(area === 'side' && i === sideFocus))
      mistakeText.text = `Mistakes: ${mistakes}`
      leftText.text = `Cells left: ${cells.filter((v) => !v).length}`
    }

    function place(value, sfx) {
      if (done || givens[cursor]) {
        play('error')
        return
      }
      const u = unitOf(cursor)
      const before = { r: unitDone('r', u.r), c: unitDone('c', u.c), b: unitDone('b', u.b) }
      cells[cursor] = value
      if (value && value !== solution[cursor]) {
        mistakes++
        play('error')
      } else if (!value) {
        play('erase')
      } else {
        // Finishing a row, column or box gets its own little arpeggio.
        const finished = (!before.r && unitDone('r', u.r)) || (!before.c && unitDone('c', u.c)) ||
                         (!before.b && unitDone('b', u.b))
        play(finished ? 'unit' : sfx || 'place')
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
      play('back')
      overlay = modal('Paused', `Level ${level.level}  -  ${clock(elapsed)}`, ['Resume', 'Restart', 'Levels', 'Quit to menu'],
        (choice) => {
          if (choice === 'Resume') closeOverlay()
          else if (choice === 'Restart') {
            write(GAME, null)
            show(gameScreen(level.level))
          } else if (choice === 'Levels') show(levelsScreen(level.level))
          else show(menuScreen())
        }, () => { play('back'); closeOverlay() })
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
      const cardW = Math.min(840, L.W - 80)
      const dim = new Graphics().rect(0, 0, L.W, H).fill({ color: 0x000000, alpha: 0.72 })
      const card = new Graphics().roundRect(L.W / 2 - cardW / 2, 140, cardW, 270 + labels.length * 140, 32)
        .fill(C.panel).stroke({ width: 3, color: C.line })
      const h = text(heading, 80, C.focus)
      h.position.set(L.W / 2, 230)
      const l = text(line, 40, C.dim)
      l.position.set(L.W / 2, 310)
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

    // The number picker: 1-9 and Clear. Beside the board in the panel, or over
    // the board's middle on a square screen, never on the cell being filled.
    function picker() {
      const layer = new Container()
      const P = compact ? 110 : Math.min(120, (SW - 20) / 3)
      const px = compact ? L.W / 2 - (P * 3) / 2 : SX + (SW - P * 3) / 2
      const cr = Math.floor(cursor / 9)
      let py = compact ? BY + 3 * CELL - P / 2 : Math.max(60, Math.min(BY + cr * CELL - P, H - P * 4 - 80))
      if (compact && cr >= 3 && cr <= 5) py = cr === 3 ? BY + 4 * CELL + 10 : BY + 10
      const back = new Graphics().roundRect(px - 20, py - 20, P * 3 + 40, P * 4 + 40, 24)
        .fill(C.panel).stroke({ width: 4, color: C.focus })
      layer.addChild(back)
      const keys = [1, 2, 3, 4, 5, 6, 7, 8, 9, 0]
      const boxes = keys.map((v, i) => {
        const g = new Graphics()
        const t = text(v ? String(v) : 'Clear', v ? Math.round(P * 0.53) : Math.round(P * 0.3))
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
            play('back')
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
      if (key === toSide && (compact ? r === 8 : c === 8)) {
        area = 'side'
        sideFocus = compact ? Math.min(2, Math.floor(c / 3)) : Math.min(2, Math.floor(r / 3))
      } else if (key === 'ArrowLeft') cursor = r * 9 + Math.max(0, c - 1)
      else if (key === 'ArrowRight') cursor = r * 9 + Math.min(8, c + 1)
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
        place(solution[i], 'hint')
      } else if (label === 'Restart') {
        play('chime')
        write(GAME, null)
        show(gameScreen(level.level))
      } else {
        play('back')
        show(menuScreen())
      }
    }

    draw()
    return {
      view,
      // A new shape: save, and lay the same game out again.
      rebuild: () => {
        if (done) return menuScreen()
        saveGame()
        return gameScreen(level.level, savedGame())
      },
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
          if (key === fromSide) {
            area = 'board'
            play('click')
            draw()
          } else if (key === sideStep[0] || key === sideStep[1]) {
            sideFocus = Math.max(0, Math.min(2, sideFocus + (key === sideStep[0] ? -1 : 1)))
            play('click')
            draw()
          } else if (key === 'Enter') {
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
          else {
            play('click')
            overlay = picker()
          }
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
  console.log(`[sudoku] ready: ${LEVELS.length} levels, ${Object.keys(progress.solved).length} solved, ` +
              `layout ${L.mode} (${L.W}x${H} design for ${app.screen.width}x${app.screen.height})`)
  // Demo mode, only in a build that asks for it (src/autoplay.js).
  if (import.meta.env.VITE_SUDOKU_AUTOPLAY) {
    const { autoplay } = await import('./autoplay.js')
    setTimeout(() => autoplay(import.meta.env.VITE_SUDOKU_AUTOPLAY), 800)
  }
})()
