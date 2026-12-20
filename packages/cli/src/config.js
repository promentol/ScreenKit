// The app's native identity and assets, for every `screenkit build <platform>`,
// read from the "screenkit" block of its package.json:
//
//   "screenkit": {
//     "appId": "com.example.sudoku",          what stores and devices know it by
//     "name": "Sudoku",                       the name under the icon
//     "icon": "resources/icon.png",           square, 1024x1024 or larger
//     "iconForeground": "resources/icon-foreground.png",  optional: the mark alone, on transparency,
//                                             for icons the system shapes (Android adaptive icons)
//     "splash": "resources/splash.png",       2732x2732, its middle kept clear of edges
//     "tvBanner": "resources/tv-banner.png",  optional, 16:9; else made from the icon
//     "backgroundColor": "#0f1420",           behind the icon and the splash
//     "engine": "spidermonkey" | { "linux": "spidermonkey", "android": "hermes" },
//     "android": { "appId": ..., "name": ..., "versionName": ..., "versionCode": ..., "abis": [...] },
//     "linux": { "arches": ["x86_64", "arm64", "armhf"] }
//   }
//
// A platform's own block overrides the shared fields for that platform; the
// command line overrides both. Unset, the id is derived from the package name,
// the name from productName or name, the version from version.

import { existsSync, readFileSync } from 'node:fs'
import { isAbsolute, join, resolve } from 'node:path'

import { appId as packageId } from './bundle.js'
import { parseColor } from './assets/png.js'
import { UsageError } from './errors.js'

const APP_ID = /^[a-zA-Z][a-zA-Z0-9_]*(\.[a-zA-Z][a-zA-Z0-9_]*)+$/
export const DEFAULT_BACKGROUND = '#0b1020'

export function readPackageJson(root) {
  try {
    return JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
  } catch {
    return {}
  }
}

/** semver "1.2.3" -> 10203; at least 1. */
export function versionCodeOf(version) {
  const m = /^(\d+)(?:\.(\d+))?(?:\.(\d+))?/.exec(String(version || ''))
  if (!m) return 1
  return Math.max(1, Number(m[1]) * 10000 + Number(m[2] || 0) * 100 + Number(m[3] || 0))
}

/** The id every platform accepts: dotted segments, each starting with a letter. */
export function derivedAppId(root) {
  return 'dev.screenkit.app.' + packageId(root).toLowerCase().replace(/[^a-z0-9_]+/g, '_').replace(/^([^a-z])/, 'a$1')
}

/**
 * The app's config for one platform. overrides: from the command line
 * ({ appId, name, versionName, versionCode, icon, splash, engine, backgroundColor }).
 */
export function appConfig(root, platform, overrides = {}) {
  const pkg = readPackageJson(root)
  const sk = pkg.screenkit || {}
  const own = (platform && sk[platform]) || {}
  const pick = (key) => overrides[key] ?? own[key] ?? sk[key]
  const file = (key) => {
    const value = pick(key)
    if (!value) return null
    const path = isAbsolute(value) ? value : resolve(root, value)
    if (!existsSync(path)) throw new UsageError(`${key} "${value}": no such file (relative to ${root})`)
    return path
  }
  const engineSetting = overrides.engine ?? own.engine ??
    (typeof sk.engine === 'object' && sk.engine ? sk.engine[platform] : sk.engine)

  const config = {
    platform,
    appId: pick('appId') || derivedAppId(root),
    name: pick('name') || pkg.productName || pkg.name || 'ScreenKit app',
    versionName: String(pick('versionName') || pkg.version || '1.0.0'),
    versionCode: Number(pick('versionCode') || versionCodeOf(pkg.version)),
    icon: file('icon'),
    iconForeground: file('iconForeground'),
    splash: file('splash'),
    tvBanner: file('tvBanner'),
    backgroundColor: pick('backgroundColor') || DEFAULT_BACKGROUND,
    engine: engineSetting || null,
    platformConfig: own,
  }
  if (!APP_ID.test(config.appId)) {
    throw new UsageError(`"${config.appId}" is not an application id: dotted segments, each starting with a ` +
                         'letter, such as com.example.sudoku')
  }
  if (!Number.isInteger(config.versionCode) || config.versionCode < 1 || config.versionCode > 2100000000) {
    throw new UsageError(`versionCode ${config.versionCode}: a whole number from 1 to 2100000000`)
  }
  try {
    parseColor(config.backgroundColor)
  } catch {
    throw new UsageError(`backgroundColor "${config.backgroundColor}": a colour such as #0b1020`)
  }
  return config
}
