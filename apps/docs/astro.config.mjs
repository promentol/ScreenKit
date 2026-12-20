// @ts-check
import { defineConfig } from 'astro/config'
import starlight from '@astrojs/starlight'

// The ScreenKit documentation site. Content lives in src/content/docs; the
// sidebar below is the only place the order of the guide is decided.
export default defineConfig({
  site: 'https://screenkit.bynarek.com',
  vite: {
    build: {
      rollupOptions: {
        // Starlight's components carry `use astro:head-inject`, which Rollup
        // reports as a directive it may not preserve when it bundles the MDX
        // page that imports them. Astro reads that directive at build time, not
        // at run time, so there is nothing to preserve. Suppressed by code and
        // by directive so any *other* module-level directive still gets through.
        onwarn(warning, warn) {
          if (
            warning.code === 'MODULE_LEVEL_DIRECTIVE' &&
            String(warning.message).includes('astro:head-inject')
          ) {
            return
          }
          warn(warning)
        },
      },
    },
  },
  integrations: [
    starlight({
      title: 'ScreenKit',
      description:
        'Ship your web app or HTML5 game to TVs, game consoles, gaming handhelds and the desktop as a native app: WebGL and a JavaScript engine over SDL3, with no browser and no WebView.',
      tableOfContents: { minHeadingLevel: 2, maxHeadingLevel: 3 },
      sidebar: [
        {
          label: 'Start here',
          items: [
            { label: 'What ScreenKit is', slug: 'start/what-screenkit-is' },
            { label: 'Quickstart', slug: 'start/quickstart' },
            { label: 'How it compares', slug: 'start/how-it-compares' },
            { label: 'How a build becomes a package', slug: 'start/build-pipeline' },
          ],
        },
        {
          label: 'Guides',
          items: [
            { label: 'Native builds, icons and splash screens', slug: 'guides/native-builds' },
            { label: 'Engines: Hermes and SpiderMonkey', slug: 'guides/engines' },
            { label: 'Canvases and WebGL', slug: 'guides/canvases' },
            { label: 'Audio', slug: 'guides/audio' },
            { label: 'Saving data: localStorage', slug: 'guides/storage' },
            { label: 'Video', slug: 'guides/video' },
            { label: 'Embedding apps with <iframe>', slug: 'guides/iframes' },
            { label: 'The CSS subset', slug: 'guides/css' },
            { label: 'Input: remotes, gamepads, mouse and touch', slug: 'guides/input' },
            { label: 'Networking', slug: 'guides/networking' },
          ],
        },
        {
          label: 'Examples',
          items: [{ autogenerate: { directory: 'examples' } }],
        },
        {
          label: 'Reference',
          items: [
            { label: 'The environment contract', slug: 'reference/environment' },
            { label: '@screenkit/shaka', slug: 'reference/shaka' },
            { label: '@screenkit/vite-plugin', slug: 'reference/vite-plugin' },
            { label: 'The screenkit CLI', slug: 'reference/cli' },
            { label: 'Targets and what runs where', slug: 'reference/targets' },
          ],
        },
      ],
    }),
  ],
})
