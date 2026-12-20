import Blits from '@lightningjs/blits'
import App from './App.js'

// ScreenKit Go's launcher. 1920x1080 is the design size, fitted to the screen.
Blits.Launch(App, 'app', {
  w: 1920,
  h: 1080,
  pixelRatio: Math.min(window.innerWidth / 1920, window.innerHeight / 1080),
  debugLevel: 0,
  renderMode: 'webgl',
  fonts: [{ family: 'lato', type: 'msdf', file: '/fonts/Lato-Regular.ttf' }],
  defaultFont: 'lato',
})
