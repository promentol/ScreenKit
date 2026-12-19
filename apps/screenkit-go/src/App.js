import Blits from '@lightningjs/blits'

import { createLobbies, devApi, rowsFor } from './servers.js'

const ROW_H = 118
const VISIBLE = 6
const POLL_MS = 1000

// The launcher's font atlas holds printable ASCII; names from the network (a
// Mac called "Narek’s MacBook Pro") are folded to it rather than drawn as '?'.
const ascii = (text) =>
  String(text)
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201c\u201d]/g, '"')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/[^\x20-\x7e]/g, '?')

// ScreenKit Go: the dev servers on this network, one row each. Up/Down moves,
// OK opens. A server a terminal pushes to this TV opens by itself.
export default Blits.Component('Launcher', {
  template: `
    <Element w="1920" h="1080" color="#0d1117">
      <Text content="ScreenKit Go" x="120" y="90" size="64" color="#f0f6fc" />
      <Text :content="$subtitle" x="122" y="178" size="30" color="#8b949e" />

      <!-- Blits renders a :for as the only child of its parent. -->
      <Element x="120" y="300">
        <Element :for="(row, index) in $visibleRows" key="$row.key" y="$row.y" w="1680" h="100"
          color="$row.background" :effects="[{ type: 'radius', props: { radius: 14 } }]">
          <Text content="$row.title" x="40" y="14" size="38" color="$row.titleColor" />
          <Text content="$row.detail" x="40" y="60" size="26" color="$row.detailColor" />
        </Element>
      </Element>

      <Element :show="$empty" x="120" y="300">
        <Text content="Looking for dev servers on this network..." size="40" color="#c9d1d9" />
        <Text content="On a computer on the same network, in your app:" y="90" size="30" color="#8b949e" />
        <Text content="npx screenkit dev" y="150" size="44" color="#79c0ff" />
        <Text content="It shows up here by itself, and this TV shows up in its terminal." y="240" size="30" color="#8b949e" />
      </Element>

      <Text :content="$footer" x="120" y="1000" size="26" color="#6e7681" />
    </Element>
  `,
  state() {
    return {
      rows: [],
      selected: 0,
      opening: '',
      device: { id: 'browser', name: 'this browser', platform: 'web' },
      // What the list shows: state, not computed -- a Blits :for follows state.
      visibleRows: [],
    }
  },
  computed: {
    empty() {
      return this.rows.length === 0
    },
    subtitle() {
      if (this.opening) return `Opening ${this.opening}...`
      const count = this.rows.length
      return `${ascii(this.device.name)}  |  ${count === 0 ? 'no dev servers yet' : count === 1 ? '1 dev server' : `${count} dev servers`}`
    },
    footer() {
      return this.rows.length ? 'OK opens it  |  in the app, Menu opens the dev menu' : ''
    },
  },
  hooks: {
    ready() {
      const dev = devApi()
      if (dev && dev.device) this.device = { ...dev.device }
      this.lobbies = createLobbies({ device: this.device, onOpen: (url) => this.open(url) })
      const refresh = () => {
        const servers = dev ? dev.servers() : []
        const selectedKey = this.rows[this.selected] && this.rows[this.selected].key
        const rows = rowsFor(servers)
        this.rows = rows
        // Keep the focus on the same server as rows come and go.
        const kept = rows.findIndex((row) => row.key === selectedKey)
        this.selected = kept >= 0 ? kept : Math.min(this.selected, Math.max(0, rows.length - 1))
        this.lobbies.sync(rows)
        this.layout()
      }
      refresh()
      this.$setInterval(refresh, POLL_MS)
    },
    destroy() {
      if (this.lobbies) this.lobbies.close()
    },
  },
  methods: {
    // The rows in view, scrolled so the focused one is on screen.
    layout() {
      const first = Math.max(0, Math.min(this.selected - VISIBLE + 1, this.rows.length - VISIBLE))
      this.visibleRows = this.rows.slice(first, first + VISIBLE).map((row, i) => ({
        ...row,
        title: ascii(row.title),
        detail: ascii(row.detail),
        y: i * ROW_H,
        background: first + i === this.selected ? '#1f6feb' : '#161b22',
        titleColor: row.compatible ? '#f0f6fc' : '#6e7681',
        detailColor: first + i === this.selected ? '#cfe1ff' : '#8b949e',
      }))
    },
    open(url) {
      const dev = devApi()
      const row = this.rows.find((r) => r.url === url)
      this.opening = row ? row.title : url
      console.log(`[screenkit go] opening ${url}`)
      if (dev) dev.open(url)
    },
  },
  input: {
    up() {
      if (this.selected > 0) this.selected--
      this.layout()
    },
    down() {
      if (this.selected < this.rows.length - 1) this.selected++
      this.layout()
    },
    enter() {
      const row = this.rows[this.selected]
      if (row && row.compatible) this.open(row.url)
    },
  },
})
