// three.js stress test: how much 3D a device sustains at its display rate, and
// what the JavaScript costs per frame -- the number that shows the engine.
//
// Procedure (the one examples/pixi-stress uses):
//   baseline   an empty scene for two seconds: the rate the display presents at.
//              The target is 90% of it, capped at 54 fps.
//   each phase starts light and grows its load ~30% per one-second window while
//              the rate holds the target; two slow windows in a row end it. The
//              result is the largest load that held. A start that never holds is
//              halved until one does, so a slow device still gets a number.
//
// Phases, from GPU-bound to JavaScript-bound:
//   meshes      separate cubes, one draw call each, rotated by three.js
//   instanced   one InstancedMesh; every instance matrix recomposed in JS each frame
//   physics     balls bouncing and colliding in a box: plain JS math, a spatial grid
//   particles   one Points cloud; every position moved in JS and re-uploaded
//
// Each window logs `stress(three): ...` with fps and the JS time per frame (the
// update alone, not the render); the end logs one `result {json}` line. On
// screen, all WebGL: a bar per phase filling with the load that held, and a
// rate bar, green while the target holds (no 2D canvas, no text).
import * as THREE from 'three'

const TARGET_SHARE = 0.9
const MAX_WINDOWS = 30
const env = import.meta.env || {}
const ONLY = env.VITE_PHASES ? String(env.VITE_PHASES).split(',') : null

// ---- the renderer, the scene and the panel ---------------------------------------

const renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance' })
renderer.setPixelRatio(1)
renderer.setSize(window.innerWidth, window.innerHeight)
renderer.autoClear = false
document.body.appendChild(renderer.domElement)

const scene = new THREE.Scene()
scene.background = new THREE.Color(0x0b1020)
const camera = new THREE.PerspectiveCamera(55, window.innerWidth / window.innerHeight, 0.1, 200)
camera.position.set(0, 0, 34)
scene.add(new THREE.AmbientLight(0xffffff, 0.45))
const sun = new THREE.DirectionalLight(0xffffff, 2.2)
sun.position.set(10, 14, 20)
scene.add(sun)

// The indicator: plain WebGL over the scene in its own orthographic camera --
// no 2D canvas, no text. One bar per phase along the bottom, filled by the load
// that held (on a log scale up to the phase's maximum), the running phase's bar
// lit; and a thin rate bar across the top, green while the frame rate holds the
// target and red when it drops. It costs a few quads a frame and no uploads.
const hudScene = new THREE.Scene()
const hudCamera = new THREE.OrthographicCamera(0, 1, 1, 0, -1, 1)
const quad = new THREE.PlaneGeometry(1, 1).translate(0.5, 0.5, 0)   // origin at the bottom-left
const flat = (color, opacity = 1) =>
  new THREE.MeshBasicMaterial({ color, transparent: opacity < 1, opacity, depthTest: false })
const PHASE_COLORS = [0x3b82f6, 0x06b6d4, 0xf59e0b, 0x8b5cf6]
const bars = []
const rateTrack = new THREE.Mesh(quad, flat(0x1a2233, 0.8))
const rateFill = new THREE.Mesh(quad, flat(0x45d483))
const rateTarget = new THREE.Mesh(quad, flat(0xffffff))
hudScene.add(rateTrack, rateFill, rateTarget)
function makeBars(count) {
  for (let i = 0; i < count; i++) {
    const track = new THREE.Mesh(quad, flat(0x1a2233, 0.8))
    const fill = new THREE.Mesh(quad, flat(PHASE_COLORS[i % PHASE_COLORS.length]))
    hudScene.add(track, fill)
    bars.push({ track, fill, value: 0, active: false })
  }
}
function layoutHud() {
  const w = window.innerWidth, h = window.innerHeight
  hudCamera.right = w
  hudCamera.top = h
  hudCamera.updateProjectionMatrix()
  const pad = Math.round(h * 0.03), bw = Math.round(w * 0.05), gap = Math.round(bw * 0.4), bh = Math.round(h * 0.22)
  bars.forEach((bar, i) => {
    bar.track.position.set(pad + i * (bw + gap), pad, 0)
    bar.track.scale.set(bw, bh, 1)
    bar.fill.position.set(pad + i * (bw + gap), pad, 0)
    bar.fill.scale.set(bw, Math.max(1, bh * bar.value), 1)
    bar.fill.material.opacity = bar.active ? 1 : 0.75
    bar.fill.material.transparent = !bar.active
  })
  const th = Math.max(4, Math.round(h * 0.012))
  rateTrack.position.set(pad, h - pad - th, 0)
  rateTrack.scale.set(w - 2 * pad, th, 1)
  rateFill.position.set(pad, h - pad - th, 0)
  rateFill.scale.set(Math.max(1, (w - 2 * pad) * rateValue), th, 1)
  rateTarget.position.set(pad + (w - 2 * pad) * rateMark - 1, h - pad - th * 2, 0)
  rateTarget.scale.set(3, th * 3, 1)
}
let rateValue = 0   // fps / display rate
let rateMark = 0.9  // the target, as a share of the display rate
function setBar(i, value, active) {
  bars.forEach((bar, k) => { bar.active = k === i && active })
  if (bars[i]) bars[i].value = Math.max(0, Math.min(1, value))
  layoutHud()
}
function setRate(fps, baseline, target) {
  rateValue = baseline ? Math.min(1, fps / baseline) : 0
  rateMark = baseline ? target / baseline : 0.9
  rateFill.material.color.setHex(fps >= target ? 0x45d483 : 0xff5c6c)
  layoutHud()
}

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight
  camera.updateProjectionMatrix()
  renderer.setSize(window.innerWidth, window.innerHeight)
  layoutHud()
})

// A seeded random, so every run builds the same scenes.
let seed = 12345
function random() {
  seed = (seed * 1664525 + 1013904223) >>> 0
  return seed / 4294967296
}
const spread = (r) => (random() * 2 - 1) * r
const COLORS = [0x3b82f6, 0xf59e0b, 0x10b981, 0xef4444, 0x8b5cf6, 0x06b6d4, 0xec4899, 0x84cc16]

// ---- the phases -------------------------------------------------------------------

// Separate meshes: one draw call each. Mostly three.js's per-object work and the GPU.
function meshesPhase() {
  const geometry = new THREE.BoxGeometry(0.6, 0.6, 0.6)
  const materials = COLORS.map((color) => new THREE.MeshStandardMaterial({ color, roughness: 0.45 }))
  const group = new THREE.Group()
  const items = []
  return {
    name: 'meshes', unit: 'meshes', start: 50, max: 20000,
    enter() { scene.add(group) },
    setLoad(n) {
      while (items.length < n) {
        const mesh = new THREE.Mesh(geometry, materials[items.length % materials.length])
        mesh.position.set(spread(22), spread(13), spread(10) - 6)
        mesh.userData.spin = [spread(2), spread(2)]
        group.add(mesh)
        items.push(mesh)
      }
      while (items.length > n) group.remove(items.pop())
    },
    update(dt) {
      for (const mesh of items) {
        mesh.rotation.x += mesh.userData.spin[0] * dt
        mesh.rotation.y += mesh.userData.spin[1] * dt
      }
    },
    exit() {
      scene.remove(group)
      items.length = 0
      group.clear()
    },
  }
}

// One InstancedMesh; each instance's matrix recomposed through Object3D in JS.
function instancedPhase() {
  const max = 60000
  const mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(0.35, 0.35, 0.35),
                                       new THREE.MeshStandardMaterial({ color: 0x06b6d4, roughness: 0.4 }), max)
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
  const pos = new Float32Array(max * 3), rot = new Float32Array(max * 2), spin = new Float32Array(max * 2)
  for (let i = 0; i < max; i++) {
    pos[i * 3] = spread(24); pos[i * 3 + 1] = spread(14); pos[i * 3 + 2] = spread(12) - 6
    spin[i * 2] = spread(3); spin[i * 2 + 1] = spread(3)
  }
  const dummy = new THREE.Object3D()
  let count = 0
  return {
    name: 'instanced', unit: 'instances', start: 500, max,
    enter() { scene.add(mesh) },
    setLoad(n) { count = n; mesh.count = n },
    update(dt) {
      for (let i = 0; i < count; i++) {
        rot[i * 2] += spin[i * 2] * dt
        rot[i * 2 + 1] += spin[i * 2 + 1] * dt
        dummy.position.set(pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2])
        dummy.rotation.set(rot[i * 2], rot[i * 2 + 1], 0)
        dummy.updateMatrix()
        mesh.setMatrixAt(i, dummy.matrix)
      }
      mesh.instanceMatrix.needsUpdate = true
    },
    exit() { scene.remove(mesh) },
  }
}

// Balls in a box: gravity, walls, and ball-ball collisions through a uniform
// grid. Plain JS math writing matrices straight into the instance buffer.
function physicsPhase() {
  const max = 20000
  const R = 0.3
  const mesh = new THREE.InstancedMesh(new THREE.SphereGeometry(R, 10, 6),
                                       new THREE.MeshStandardMaterial({ color: 0xf59e0b, roughness: 0.35 }), max)
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
  const px = new Float32Array(max), py = new Float32Array(max), pz = new Float32Array(max)
  const vx = new Float32Array(max), vy = new Float32Array(max), vz = new Float32Array(max)
  const BX = 20, BY = 12, BZ = 6
  const CELL = R * 2
  const GX = Math.ceil((BX * 2) / CELL), GY = Math.ceil((BY * 2) / CELL)
  const heads = new Int32Array(GX * GY), next = new Int32Array(max)
  const m = mesh.instanceMatrix.array
  let count = 0
  function spawn(i) {
    px[i] = spread(BX - 1); py[i] = random() * BY; pz[i] = spread(BZ - 1)
    vx[i] = spread(6); vy[i] = spread(2); vz[i] = spread(3)
  }
  for (let i = 0; i < max; i++) {
    spawn(i)
    m[i * 16] = 1; m[i * 16 + 5] = 1; m[i * 16 + 10] = 1; m[i * 16 + 15] = 1
  }
  return {
    name: 'physics', unit: 'balls', start: 100, max,
    enter() { scene.add(mesh) },
    setLoad(n) { count = n; mesh.count = n },
    update(dt) {
      const step = Math.min(dt, 1 / 20)
      heads.fill(-1)
      for (let i = 0; i < count; i++) {
        vy[i] -= 18 * step
        px[i] += vx[i] * step; py[i] += vy[i] * step; pz[i] += vz[i] * step
        if (px[i] < -BX) { px[i] = -BX; vx[i] = -vx[i] }
        if (px[i] > BX) { px[i] = BX; vx[i] = -vx[i] }
        if (py[i] < -BY) { py[i] = -BY; vy[i] = -vy[i] * 0.92 + 2 }
        if (py[i] > BY) { py[i] = BY; vy[i] = -vy[i] }
        if (pz[i] < -BZ) { pz[i] = -BZ; vz[i] = -vz[i] }
        if (pz[i] > BZ) { pz[i] = BZ; vz[i] = -vz[i] }
        const cx = Math.min(GX - 1, Math.max(0, ((px[i] + BX) / CELL) | 0))
        const cy = Math.min(GY - 1, Math.max(0, ((py[i] + BY) / CELL) | 0))
        const cell = cy * GX + cx
        next[i] = heads[cell]
        heads[cell] = i
      }
      // Collisions with the neighbouring cells: swap the velocity along the normal.
      const D = R * 2, D2 = D * D
      for (let i = 0; i < count; i++) {
        const cx = Math.min(GX - 1, Math.max(0, ((px[i] + BX) / CELL) | 0))
        const cy = Math.min(GY - 1, Math.max(0, ((py[i] + BY) / CELL) | 0))
        for (let oy = -1; oy <= 1; oy++) {
          const y = cy + oy
          if (y < 0 || y >= GY) continue
          for (let ox = -1; ox <= 1; ox++) {
            const x = cx + ox
            if (x < 0 || x >= GX) continue
            for (let j = heads[y * GX + x]; j !== -1; j = next[j]) {
              if (j <= i) continue
              const dx = px[j] - px[i], dy = py[j] - py[i], dz = pz[j] - pz[i]
              const d2 = dx * dx + dy * dy + dz * dz
              if (d2 >= D2 || d2 === 0) continue
              const d = Math.sqrt(d2), nx = dx / d, ny = dy / d, nz = dz / d
              const rel = (vx[i] - vx[j]) * nx + (vy[i] - vy[j]) * ny + (vz[i] - vz[j]) * nz
              if (rel > 0) {
                vx[i] -= rel * nx; vy[i] -= rel * ny; vz[i] -= rel * nz
                vx[j] += rel * nx; vy[j] += rel * ny; vz[j] += rel * nz
              }
              const push = (D - d) / 2
              px[i] -= nx * push; py[i] -= ny * push; pz[i] -= nz * push
              px[j] += nx * push; py[j] += ny * push; pz[j] += nz * push
            }
          }
        }
        m[i * 16 + 12] = px[i]; m[i * 16 + 13] = py[i]; m[i * 16 + 14] = pz[i] - 6
      }
      mesh.instanceMatrix.needsUpdate = true
    },
    exit() { scene.remove(mesh) },
  }
}

// One Points cloud swirling: every position computed in JS and re-uploaded.
function particlesPhase() {
  const max = 400000
  const positions = new Float32Array(max * 3)
  const seedA = new Float32Array(max), seedR = new Float32Array(max), seedY = new Float32Array(max)
  for (let i = 0; i < max; i++) {
    seedA[i] = random() * Math.PI * 2; seedR[i] = 2 + random() * 18; seedY[i] = spread(10)
  }
  const geometry = new THREE.BufferGeometry()
  const attribute = new THREE.BufferAttribute(positions, 3)
  attribute.setUsage(THREE.DynamicDrawUsage)
  geometry.setAttribute('position', attribute)
  const points = new THREE.Points(geometry, new THREE.PointsMaterial({ color: 0x8b5cf6, size: 0.12 }))
  let count = 0
  let t = 0
  return {
    name: 'particles', unit: 'particles', start: 2000, max,
    enter() { scene.add(points) },
    setLoad(n) { count = n; geometry.setDrawRange(0, n) },
    update(dt) {
      t += dt
      for (let i = 0; i < count; i++) {
        const a = seedA[i] + t * (6 / seedR[i])
        const r = seedR[i]
        positions[i * 3] = Math.cos(a) * r
        positions[i * 3 + 1] = seedY[i] + Math.sin(t * 2 + r) * 0.8
        positions[i * 3 + 2] = Math.sin(a) * r * 0.6 - 6
      }
      attribute.addUpdateRange(0, count * 3)
      attribute.needsUpdate = true
    },
    exit() { scene.remove(points) },
  }
}

// ---- the procedure ------------------------------------------------------------------

// Each phase is built when it starts, so one phase's buffers are never live
// while another is measured.
const MAKERS = { meshes: meshesPhase, instanced: instancedPhase, physics: physicsPhase, particles: particlesPhase }
const PHASES = Object.keys(MAKERS).filter((name) => !ONLY || ONLY.includes(name))
  .map((name) => ({ name, make: MAKERS[name] }))

const log = (line) => console.log(`stress(three): ${line}`)
const results = {}
const units = {}
let state = 'baseline'
let index = -1
let phase = null
let target = 0
let load = 0
let held = 0
let slow = 0
let windows = 0
let windowStart = performance.now()
let frames = 0
let jsTime = 0
let renderTime = 0
let baselineFps = 0
let last = performance.now()

function grow(n) { return Math.min(phase.max, Math.max(n + 1, Math.round(n * 1.3))) }

// Start a fresh measuring window after a phase's scene is built, so building it
// is never counted as the load's.
function restartWindow() {
  windowStart = performance.now()
  last = windowStart
  frames = 0
  jsTime = 0
  renderTime = 0
}

// A bar's fill: the load on a log scale from 1 to the phase's maximum.
const fillOf = (n, max) => (n > 0 ? Math.log(n + 1) / Math.log(max + 1) : 0)

function startPhase() {
  index++
  if (phase) phase.exit()
  phase = PHASES[index] ? PHASES[index].make() : null
  if (phase) units[phase.name] = phase.unit
  if (!phase) {
    state = 'done'
    const summary = PHASES.map((p) => `${p.name} ${results[p.name].load} ${units[p.name]} (JS ${results[p.name].js.toFixed(1)} ms)`)
    log(`result ${JSON.stringify({ engine: 'three', target, results })}`)
    for (const line of summary) log(`  ${line}`)
    setBar(-1, 0, false)
    restartWindow()
    return
  }
  state = 'phase'
  load = phase.start
  held = 0
  slow = 0
  windows = 0
  phase.enter()
  phase.setLoad(load)
  setBar(index, 0, true)
  restartWindow()
}

function endWindow(now) {
  const seconds = (now - windowStart) / 1000
  const fps = frames / seconds
  const js = frames ? jsTime / frames : 0
  const framesSeen = frames
  windowStart = now
  frames = 0
  jsTime = 0
  const renderMs = renderTime / Math.max(1, framesSeen)
  renderTime = 0
  if (state === 'baseline') {
    baselineFps = fps
    target = Math.min(54, Math.round(fps * TARGET_SHARE))
    log(`baseline ${fps.toFixed(1)} fps, target ${target} fps`)
    startPhase()
    return
  }
  if (state !== 'phase') return
  windows++
  const ok = fps >= target
  setRate(fps, baselineFps, target)
  log(`${phase.name} ${load} ${phase.unit}: ${fps.toFixed(1)} fps, JS update ${js.toFixed(2)} ms, ` +
      `three.js render ${renderMs.toFixed(1)} ms per frame${ok ? '' : ' (slow)'}`)
  if (ok) {
    held = load
    results[phase.name] = { load, fps: Math.round(fps * 10) / 10, js: Math.round(js * 100) / 100,
                            render: Math.round(renderMs * 10) / 10 }
    slow = 0
    setBar(index, fillOf(load, phase.max), true)
    if (load >= phase.max || windows >= MAX_WINDOWS) return finishPhase()
    load = grow(load)
    phase.setLoad(load)
    return
  }
  slow++
  if (held === 0) {
    // Not even the start holds: halve until something does, or give up at 1.
    if (load <= 1) return finishPhase()
    load = Math.max(1, Math.floor(load / 2))
    phase.setLoad(load)
    slow = 0
    return
  }
  if (slow >= 2 || windows >= MAX_WINDOWS) finishPhase()
}

function finishPhase() {
  if (!results[phase.name]) results[phase.name] = { load: 0, fps: 0, js: 0 }
  log(`${phase.name}: ${results[phase.name].load} ${phase.unit} held ${target} fps (JS ${results[phase.name].js} ms/frame)`)
  startPhase()
}

makeBars(PHASES.length)
layoutHud()
restartWindow()
renderer.setAnimationLoop(() => {
  const now = performance.now()
  const dt = Math.min(0.1, (now - last) / 1000)
  last = now
  if (phase && state === 'phase') {
    const t0 = performance.now()
    phase.update(dt)
    jsTime += performance.now() - t0
  }
  const r0 = performance.now()
  renderer.clear()
  renderer.render(scene, camera)
  renderTime += performance.now() - r0
  renderer.clearDepth()
  renderer.render(hudScene, hudCamera)
  frames++
  const windowLength = state === 'baseline' ? 2000 : 1000
  if (now - windowStart >= windowLength) endWindow(now)
})
