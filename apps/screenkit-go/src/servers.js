// What the launcher knows about the dev servers on the LAN, kept apart from the
// UI so it can be tested without a renderer.
//
// The host finds servers (`_screenkit._tcp`, runtime/dev/apple/Discovery.mm and the
// Android NsdManager browser) and `__screenkit.dev.servers()` hands back what it
// has found. For each one the launcher also joins the server's lobby
// (/@screenkit/lobby, SSE): that is how this TV shows up in the `screenkit dev`
// terminal, and how a key pressed there opens the app here.

/** The dev protocol this launcher speaks (@screenkit/vite-plugin's DEV_PROTOCOL). */
export const DEV_PROTOCOL = 1

/** `__screenkit.dev`, or null outside a ScreenKit Go host (a browser tab on `vite dev`). */
export function devApi(global = globalThis) {
  return (global.__screenkit && global.__screenkit.dev) || null
}

/** A server as a launcher row. */
export function describe(server) {
  const txt = server.txt || {}
  const proto = Number(txt.proto)
  let compatible = true
  let reason = ''
  if (!Number.isFinite(proto)) {
    compatible = false
    reason = 'not a ScreenKit dev server'
  } else if (proto > DEV_PROTOCOL) {
    compatible = false
    reason = 'needs a newer ScreenKit Go'
  } else if (proto < DEV_PROTOCOL) {
    compatible = false
    reason = 'update @screenkit/vite-plugin in this project'
  }
  const where = server.url.replace(/^https?:\/\//, '').replace(/\/$/, '')
  return {
    key: server.name,
    url: server.url,
    title: txt.name || server.name,
    detail: compatible ? `${where}  |  Vite ${txt.vite || '?'}` : `${where}  |  ${reason}`,
    compatible,
  }
}

/**
 * Rows for the servers: one per URL, sorted by title so the list does not jump
 * about. A dev server that stopped without saying goodbye stays in the LAN's
 * mDNS caches until its records expire, and a restart on the same port is a new
 * instance name at the same address -- one row is the server that is there.
 */
export function rowsFor(servers) {
  const byUrl = new Map()
  for (const server of servers) byUrl.set(server.url, server)
  return [...byUrl.values()].map(describe).sort((a, b) => a.title.localeCompare(b.title) || a.key.localeCompare(b.key))
}

/**
 * One lobby connection per compatible server. `sync` opens and closes them as
 * servers come and go; `onOpen(url)` runs when a terminal pushes the app here.
 */
export function createLobbies({ device, onOpen, EventSourceImpl = globalThis.EventSource }) {
  const open = new Map()
  const query = `device=${encodeURIComponent(device.id)}&name=${encodeURIComponent(device.name)}&platform=${encodeURIComponent(device.platform)}`
  return {
    sync(rows) {
      const wanted = new Set(rows.filter((row) => row.compatible).map((row) => row.url))
      for (const [url, source] of open) {
        if (!wanted.has(url)) {
          source.close()
          open.delete(url)
        }
      }
      if (!EventSourceImpl) return
      for (const url of wanted) {
        if (open.has(url)) continue
        const source = new EventSourceImpl(`${url}@screenkit/lobby?${query}`)
        source.onmessage = (event) => {
          let message
          try {
            message = JSON.parse(event.data)
          } catch {
            return
          }
          // The server this lobby belongs to, at the address this TV reached it
          // by -- never a URL in the message, which may be the laptop's localhost.
          if (message.type === 'open') onOpen(url)
        }
        open.set(url, source)
      }
    },
    close() {
      for (const source of open.values()) source.close()
      open.clear()
    },
    get size() {
      return open.size
    },
  }
}
