// Pixi3D on PixiJS 7: a lit, physically based scene under a 2D Pixi HUD.
//
//   - a gold cube turning in the middle, a ring of spheres from rough to
//     polished and from plastic to metal, on a floor;
//   - a sun and a warm lamp, Pixi3D's own PBR shading;
//   - Pixi3D's orbit camera: drag to orbit, scroll (or pinch-less wheel) to zoom,
//     with the arrow keys and +/- doing the same from a remote or keyboard;
//   - click or tap a shape to change its colour: Pixi3D's picking renders the
//     scene's ids into a small framebuffer and reads the one under the pointer.
//
// Plain Pixi3D and Pixi: nothing here knows it runs on ScreenKit.
import { Application, Container, Graphics, Text } from 'pixi.js'
import {
  CameraOrbitControl, Color, LightingEnvironment, Light, LightType, Mesh3D, PickingHitArea,
} from 'pixi3d/pixi7'

const app = new Application({ backgroundColor: 0x0f1420, resizeTo: window, antialias: true })
document.body.appendChild(app.view)

// ---- lights -------------------------------------------------------------------

const sun = new Light()
sun.type = LightType.directional
sun.intensity = 1.4
sun.rotationQuaternion.setEulerAngles(50, -35, 0)
LightingEnvironment.main.lights.push(sun)

const lamp = new Light()
lamp.type = LightType.point
lamp.range = 14
lamp.intensity = 18
lamp.color = new Color(1, 0.78, 0.55)
lamp.position.set(-3, 3, 2.5)
LightingEnvironment.main.lights.push(lamp)

// ---- the scene ----------------------------------------------------------------

const PALETTE = [
  [0.95, 0.75, 0.25], [0.23, 0.51, 0.96], [0.06, 0.73, 0.51], [0.94, 0.27, 0.27],
  [0.55, 0.36, 0.96], [0.02, 0.71, 0.83], [0.93, 0.28, 0.60], [0.52, 0.80, 0.09],
]
const shapes = []

function paint(mesh, index) {
  const [r, g, b] = PALETTE[index % PALETTE.length]
  mesh.material.baseColor = new Color(r, g, b)
  mesh.colorIndex = index
}

// Click or tap: the next colour. Picking is per object, against what is drawn.
function pickable(mesh) {
  mesh.eventMode = 'static'
  mesh.cursor = 'pointer'
  mesh.hitArea = new PickingHitArea(mesh)
  mesh.on('pointertap', () => {
    paint(mesh, mesh.colorIndex + 1)
    taps++
    status.text = `${mesh.label}: colour ${mesh.colorIndex % PALETTE.length + 1} of ${PALETTE.length}  -  ${taps} taps`
    console.log(`pixi3d: tapped the ${mesh.label}`)
  })
  shapes.push(mesh)
}

const floor = app.stage.addChild(Mesh3D.createPlane())
floor.scale.set(7, 1, 7)
floor.y = -1.2
floor.material.baseColor = new Color(0.16, 0.19, 0.26)
floor.material.roughness = 0.95
floor.material.metallic = 0

const cube = app.stage.addChild(Mesh3D.createCube())
cube.label = 'cube'
cube.scale.set(0.75)
// No environment map, so a full metal reflects nothing and reads as dark:
// a little metal, a lot of shine.
cube.material.metallic = 0.25
cube.material.roughness = 0.3
paint(cube, 0)
pickable(cube)

// Six spheres in a ring: roughness rises one way round, metal the other.
for (let i = 0; i < 6; i++) {
  const sphere = app.stage.addChild(Mesh3D.createSphere())
  const angle = (i / 6) * Math.PI * 2
  sphere.position.set(Math.cos(angle) * 3, -0.6, Math.sin(angle) * 3)
  sphere.scale.set(0.6)
  sphere.label = `sphere ${i + 1}`
  sphere.material.roughness = 0.1 + i * 0.16
  sphere.material.metallic = i % 2 ? 0.45 : 0
  paint(sphere, i + 1)
  pickable(sphere)
}

// ---- the camera ---------------------------------------------------------------

const control = new CameraOrbitControl(app.view)
control.angles.x = 22
control.angles.y = -30
control.distance = 9
control.enableDamping = true

// The remote: arrows orbit, + and - (or OK and Back's neighbours) zoom.
window.addEventListener('keydown', (e) => {
  const step = 6
  if (e.key === 'ArrowLeft') control.angles.y -= step
  else if (e.key === 'ArrowRight') control.angles.y += step
  else if (e.key === 'ArrowUp') control.angles.x = Math.min(85, control.angles.x + step)
  else if (e.key === 'ArrowDown') control.angles.x = Math.max(-5, control.angles.x - step)
  else if (e.key === '+' || e.key === '=' || e.key === 'PageUp') control.distance = Math.max(3, control.distance - 1)
  else if (e.key === '-' || e.key === 'PageDown') control.distance = Math.min(20, control.distance + 1)
})

// ---- the HUD: plain 2D Pixi, drawn over the 3D ------------------------------------

const hud = app.stage.addChild(new Container())
const panel = hud.addChild(new Graphics())
const title = hud.addChild(new Text('Pixi3D on ScreenKit', { fontFamily: 'Arial', fontSize: 34, fontWeight: 'bold', fill: 0xffc94d }))
const help = hud.addChild(new Text('drag to orbit  -  scroll to zoom  -  click a shape  -  arrows on a remote',
                                   { fontFamily: 'Arial', fontSize: 20, fill: 0xe8ecf4 }))
const status = hud.addChild(new Text('click or tap a shape to change its colour', { fontFamily: 'Arial', fontSize: 20, fill: 0x8b96ad }))
let taps = 0

function layout() {
  const margin = Math.round(app.screen.height * 0.03)
  title.position.set(margin + 18, margin + 12)
  help.position.set(margin + 18, title.y + title.height + 6)
  status.position.set(margin + 18, help.y + help.height + 4)
  const width = Math.max(title.width, help.width, status.width) + 36
  panel.clear().beginFill(0x0b1020, 0.72).drawRoundedRect(margin, margin, width, status.y + status.height + 12 - margin, 12).endFill()
}
layout()
window.addEventListener('resize', layout)

// ---- motion ---------------------------------------------------------------------

let time = 0
app.ticker.add((delta) => {
  time += delta / 60
  cube.rotationQuaternion.setEulerAngles(time * 25, time * 40, 0)
  cube.y = Math.sin(time * 1.4) * 0.15
})

console.log(`pixi3d: ready, ${shapes.length} pickable shapes, ${app.screen.width}x${app.screen.height}`)
