import { defineConfig } from 'vite'
import solidPlugin from 'vite-plugin-solid'

export default defineConfig({
  plugins: [
    // Solid TV compiles JSX with Solid's universal renderer, pointed at Lightning.
    solidPlugin({ solid: { moduleName: '@solidtv/solid', generate: 'universal' } }),
  ],
  resolve: {
    dedupe: ['solid-js', '@solidtv/solid', '@solidtv/renderer'],
  },
  optimizeDeps: {
    exclude: ['@solidtv/solid', '@solidtv/renderer'],
  },
  server: { port: 5177 },
})
