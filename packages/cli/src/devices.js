// ScreenKit Go devices as `screenkit dev` shows and picks them.

const PLATFORMS = { android: 'Android TV', tvos: 'Apple TV', macos: 'macOS', web: 'browser' }

/** The footer `screenkit dev` prints when the connected devices change. */
export function formatDevices(devices) {
  if (devices.length === 0) {
    return '[screenkit] no ScreenKit Go devices yet: open ScreenKit Go on a TV on this network'
  }
  const lines = devices.map(
    (device, i) => `  ${i < 9 ? i + 1 : ' '}  ${device.name}  (${PLATFORMS[device.platform] ?? device.platform})`,
  )
  return ['[screenkit] ScreenKit Go devices -- press a number to open the app there, r reloads all, q quits', ...lines].join('\n')
}

/** The device `--device <query>` names: by id, then by name, exactly, then as a case-insensitive prefix. */
export function matchDevice(devices, query) {
  if (!query) return undefined
  const lower = query.toLowerCase()
  return (
    devices.find((d) => d.id === query) ??
    devices.find((d) => d.name === query) ??
    devices.find((d) => d.name.toLowerCase().startsWith(lower))
  )
}

/** A stable key for "did the list change". */
export function devicesKey(devices) {
  return devices.map((d) => `${d.id}:${d.name}`).join('|')
}
