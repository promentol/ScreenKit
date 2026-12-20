// KAPLAY hello world: a bean you move with the arrow keys or a gamepad's
// d-pad, collecting stars. Plain KAPLAY -- nothing here is specific to ScreenKit.
import kaplay from 'kaplay'

// The game is laid out at 1080p and scaled to the screen: 0.6667 on a 720p TV,
// 2 on 4K.
const k = kaplay({
  width: 1920,
  height: 1080,
  scale: window.innerHeight / 1080,
  background: [17, 20, 24],
  global: false,
})

k.loadBean()
// A short rising chirp (public/star.wav, made by scripts/make-star-sound.mjs),
// decoded by decodeAudioData and played through Web Audio.
k.loadSound('star', '/star.wav')
// Background music (tools/sounds/make-sounds.mjs) through KAPLAY's loadMusic,
// which streams it with an <audio> element.
k.loadMusic('music', '/music.wav')

const SPEED = 600

k.add([k.text('Hello, KAPLAY!', { size: 96 }), k.pos(120, 100)])
k.add([
  k.text('Running natively on ScreenKit. Arrow keys or d-pad to move.', { size: 36 }),
  k.pos(120, 230),
  k.color(176, 180, 186),
])

const score = k.add([k.text('Stars: 0', { size: 56 }), k.pos(120, 960), { value: 0 }])

const player = k.add([k.sprite('bean'), k.pos(960, 600), k.anchor('center'), k.scale(2), k.area(), 'player'])

const moves = {
  left: k.vec2(-1, 0),
  right: k.vec2(1, 0),
  up: k.vec2(0, -1),
  down: k.vec2(0, 1),
}
for (const [dir, v] of Object.entries(moves)) {
  k.onKeyDown(dir, () => player.move(v.scale(SPEED)))
  k.onGamepadButtonDown(`dpad-${dir}`, () => player.move(v.scale(SPEED)))
}
k.onGamepadStick('left', (v) => player.move(v.scale(SPEED)))

function spawnStar() {
  k.add([
    k.rect(36, 36),
    k.color(255, 209, 102),
    k.pos(k.rand(160, 1760), k.rand(340, 900)),
    k.anchor('center'),
    k.rotate(45),
    k.area(),
    'star',
  ])
}

player.onCollide('star', (star) => {
  k.destroy(star)
  k.play('star', { detune: score.value * 100 })
  score.value += 1
  score.text = `Stars: ${score.value}`
  spawnStar()
})

for (let i = 0; i < 3; i++) spawnStar()

k.onLoad(() => {
  const music = k.play('music', { loop: true, volume: 0.5 })
  console.log(`[sound] kaplay: music playing (paused=${music.paused})`)
})
