// LAN discovery: while `vite dev` listens, advertise it as `_screenkit._tcp`
// over mDNS (Bonjour), so ScreenKit Go on a TV lists it without anyone typing an
// address. Withdrawn when the server closes.
//
// TXT record (what the launcher shows and checks):
//   name    the app's package.json name
//   url     the dev server's LAN URL -- what the device connects to, so it never
//           has to resolve a .local host name
//   path    the server's base
//   vite    the Vite version serving it
//   proto   the dev protocol (dev.js routes + dev-client.js); a launcher that
//           speaks another one shows the server as incompatible
//
// Opt out with screenkit({ discovery: false }) or SCREENKIT_DISCOVERY=0.

import { readFileSync } from 'node:fs'
import { hostname, networkInterfaces } from 'node:os'
import { join } from 'node:path'

export const SERVICE_TYPE = 'screenkit'
export const DEV_PROTOCOL = 1

/** The first non-internal IPv4 address: what a TV on the same LAN can reach. */
export function lanAddress(interfaces = networkInterfaces()) {
  for (const list of Object.values(interfaces)) {
    for (const entry of list ?? []) {
      if ((entry.family === 'IPv4' || entry.family === 4) && !entry.internal) return entry.address
    }
  }
  return undefined
}

function appName(root) {
  try {
    return JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).name || 'app'
  } catch {
    return 'app'
  }
}

/** The service a dev server is advertised as. */
export function describeService({ root, port, base = '/', viteVersion, address = lanAddress(), host = hostname() }) {
  const name = appName(root)
  const url = address ? `http://${address}:${port}${base}` : undefined
  return {
    // Unique on the LAN: two machines can serve the same app.
    name: `${name} on ${host.replace(/\.local$/, '')}`.slice(0, 63),
    type: SERVICE_TYPE,
    protocol: 'tcp',
    port,
    txt: { name, path: base, vite: viteVersion, proto: String(DEV_PROTOCOL), ...(url ? { url } : {}) },
  }
}

/**
 * Advertise `server` once it listens; returns a stop function. `bonjour` is
 * injectable for tests.
 */
export async function advertise(server, { viteVersion, bonjour } = {}) {
  if (process.env.SCREENKIT_DISCOVERY === '0') return () => {}
  const httpServer = server.httpServer
  if (!httpServer) return () => {}
  let instance = bonjour
  let published = null
  const start = async () => {
    const address = httpServer.address()
    if (!address || typeof address !== 'object') return
    if (!instance) {
      const { Bonjour } = await import('bonjour-service')
      instance = new Bonjour()
    }
    const service = describeService({
      root: server.config.root,
      port: address.port,
      base: server.config.base,
      viteVersion,
    })
    published = instance.publish(service)
    published.on?.('error', (err) => server.config.logger.warn(`[screenkit] LAN discovery: ${err.message}`))
    server.config.logger.info(`  ➜  ScreenKit Go: advertised as "${service.name}"`)
  }
  const stop = () => {
    if (published) published.stop?.()
    published = null
    if (instance && !bonjour) instance.destroy()
    instance = null
  }
  if (httpServer.listening) await start()
  else httpServer.once('listening', () => start().catch(() => {}))
  httpServer.once('close', stop)
  return stop
}
