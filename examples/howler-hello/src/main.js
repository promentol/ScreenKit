// Howler.js on ScreenKit: both of Howler's paths.
//   - the chime through Web Audio (Howler's default), once a second;
//   - the music with `html5: true`, through an <audio> element.
// The screen pulses with the chime: a WebGL clear colour, no other drawing.
import { Howl, Howler } from 'howler'

const canvas = document.createElement('canvas')
document.body.appendChild(canvas)
const gl = canvas.getContext('webgl')

let flash = 0
const chime = new Howl({
  src: ['/chime.wav'],
  onplay: () => { flash = 1 },
  onload: () => {
    chime.play()
    setInterval(() => chime.play(), 1000)
    console.log(`[sound] howler: chime playing through ${Howler.usingWebAudio ? 'Web Audio' : 'HTML5 audio'}`)
  },
  onloaderror: (id, error) => console.error(`[sound] howler: chime failed to load: ${error}`),
})

const music = new Howl({
  src: ['/music.wav'],
  html5: true,
  loop: true,
  volume: 0.5,
  onplay: () => console.log('[sound] howler: music playing through <audio>'),
  onloaderror: (id, error) => console.error(`[sound] howler: music failed to load: ${error}`),
  onplayerror: (id, error) => console.error(`[sound] howler: music failed to play: ${error}`),
})
music.play()

function frame() {
  flash *= 0.92
  gl.clearColor(0.06 + 0.3 * flash, 0.09 + 0.2 * flash, 0.15 + 0.5 * flash, 1)
  gl.clear(gl.COLOR_BUFFER_BIT)
  requestAnimationFrame(frame)
}
frame()
