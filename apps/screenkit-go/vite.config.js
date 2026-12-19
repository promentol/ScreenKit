import { defineConfig } from 'vite'
import blits from '@lightningjs/blits/vite'

export default defineConfig({
  plugins: [blits],
  server: { port: 5190 },
})
