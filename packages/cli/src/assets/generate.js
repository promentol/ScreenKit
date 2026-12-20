// Icons and splash screens for every platform, generated from the app's few
// source images (src/config.js) -- what @capacitor/assets does for Capacitor.
//
//   icon            square; the launcher icon everywhere
//   iconForeground  optional: the mark on transparency, for Android's adaptive
//                   icon (the system draws the background and cuts the shape);
//                   without it the icon is shrunk into the adaptive safe zone
//   splash          square, 2732x2732, centre-cropped to each screen
//   tvBanner        optional 16:9 Android TV banner; else the icon on the colour
//
// With no icon at all, the app gets its initial on its background colour
// (default-icon.js), so every build has one.

import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs'
import { dirname, join } from 'node:path'

import { ICNS_TYPES, ICO_SIZES, writeIco, writeIcns } from './containers.js'
import { defaultIcon } from './default-icon.js'
import { contain, cover, createImage, decodePng, drawImage, encodePng, parseColor, resize } from './png.js'

function load(path, what) {
  if (!path) return null
  let image
  try {
    image = decodePng(readFileSync(path))
  } catch (error) {
    throw new Error(`${what} ${path}: ${error.message}`)
  }
  return image
}

/** The decoded sources, with the defaults filled in. */
export function loadSources(config) {
  const background = parseColor(config.backgroundColor)
  background[3] = 255
  const icon = load(config.icon, 'icon') || defaultIcon(config.name, config.backgroundColor)
  if (config.icon && icon.width !== icon.height) {
    throw new Error(`icon ${config.icon} is ${icon.width}x${icon.height}: it must be square (1024x1024)`)
  }
  if (config.icon && icon.width < 512) {
    console.warn(`[screenkit] icon ${config.icon} is ${icon.width}px; 1024x1024 keeps the large sizes sharp`)
  }
  return {
    background,
    icon,
    foreground: load(config.iconForeground, 'iconForeground'),
    splash: load(config.splash, 'splash'),
    banner: load(config.tvBanner, 'tvBanner'),
  }
}

/** Write only when the bytes differ, so a native build that watches the files does not redo its work. */
function put(file, bytes, written) {
  mkdirSync(dirname(file), { recursive: true })
  const buffer = typeof bytes === 'string' ? Buffer.from(bytes) : bytes
  if (!existsSync(file) || !readFileSync(file).equals(buffer)) writeFileSync(file, buffer)
  written.push(file)
}

/** The icon on its background colour, opaque: for platforms that show no transparency. */
function opaqueIcon(sources, size) {
  return drawImage(createImage(size, size, sources.background), resize(sources.icon, size, size), 0, 0)
}

/** A splash of w x h: the splash image centre-cropped, else the icon on the colour. */
export function splashImage(sources, width, height) {
  if (sources.splash) return cover(sources.splash, width, height, { background: sources.background })
  const canvas = createImage(width, height, sources.background)
  const size = Math.round(Math.min(width, height) * 0.2)
  return drawImage(canvas, resize(sources.icon, size, size), Math.round((width - size) / 2),
                   Math.round((height - size) / 2))
}

const hex = (rgba) => '#' + rgba.slice(0, 3).map((v) => v.toString(16).padStart(2, '0')).join('')

// ---- Android ----------------------------------------------------------------------

export const ANDROID_DENSITIES = { mdpi: 1, hdpi: 1.5, xhdpi: 2, xxhdpi: 3, xxxhdpi: 4 }

/**
 * A res/ directory overlaid on the host's own (runtime/android/app/src/main/res):
 * the same resource names, so the app's replace the host's. Returns the files written.
 */
export function androidResources(config, outDir, sources = loadSources(config)) {
  const written = []
  const xml = (path, body) => put(join(outDir, path), `<?xml version="1.0" encoding="utf-8"?>\n${body}\n`, written)
  const android = 'xmlns:android="http://schemas.android.com/apk/res/android"'

  // The adaptive icon's foreground: 108dp, of which the middle 72dp shows and
  // the middle 66dp survives every mask.
  const foreground = (size) => {
    if (sources.foreground) return contain(sources.foreground, size, size)
    return contain(sources.icon, size, size, { scale: 66 / 108 })
  }
  for (const [density, scale] of Object.entries(ANDROID_DENSITIES)) {
    put(join(outDir, `drawable-${density}/screenkit_launcher.png`), encodePng(opaqueIcon(sources, Math.round(48 * scale))), written)
    put(join(outDir, `drawable-${density}/screenkit_foreground.png`), encodePng(foreground(Math.round(108 * scale))), written)
  }
  xml('drawable/icon.xml', `<bitmap ${android} android:src="@drawable/screenkit_launcher" />`)
  xml('drawable-anydpi-v26/icon.xml',
      `<adaptive-icon ${android}>\n    <background android:drawable="@color/screenkit_background" />\n` +
      `    <foreground android:drawable="@drawable/screenkit_foreground" />\n</adaptive-icon>`)

  // The Android TV banner: 320x180dp, shipped at xhdpi.
  const banner = sources.banner ? cover(sources.banner, 640, 360, { background: sources.background })
                                : (() => {
                                    const canvas = createImage(640, 360, sources.background)
                                    const size = 216
                                    return drawImage(canvas, resize(sources.icon, size, size), (640 - size) / 2, (360 - size) / 2)
                                  })()
  put(join(outDir, 'drawable-xhdpi/screenkit_banner.png'), encodePng(banner, { opaque: true }), written)
  xml('drawable/banner.xml', `<bitmap ${android} android:src="@drawable/screenkit_banner" />`)

  // The splash: the window's background until the app draws its first frame.
  // Android 12+ shows its own splash first (the icon on the colour), then this.
  put(join(outDir, 'drawable-nodpi/screenkit_splash_image.png'),
      encodePng(splashImage(sources, 1920, 1920), { opaque: true }), written)
  xml('drawable/screenkit_splash.xml',
      `<layer-list ${android}>\n    <item android:drawable="@color/screenkit_background" />\n` +
      '    <item>\n        <bitmap android:gravity="center" android:src="@drawable/screenkit_splash_image" />\n' +
      '    </item>\n</layer-list>')
  xml('drawable/screenkit_splash_icon.xml', `<bitmap ${android} android:src="@drawable/screenkit_foreground" />`)
  xml('values/screenkit_brand.xml',
      `<resources>\n    <color name="screenkit_background">${hex(sources.background)}</color>\n</resources>`)
  return written
}

// ---- desktop ----------------------------------------------------------------------

export const LINUX_ICON_SIZES = [16, 24, 32, 48, 64, 128, 256, 512]

/** share/icons/hicolor/<n>x<n>/apps/<id>.png and share/applications/<id>.desktop under outDir. */
export function linuxIcons(config, outDir, { exec = config.appId, categories = 'Game;' } = {},
                           sources = loadSources(config)) {
  const written = []
  for (const size of LINUX_ICON_SIZES) {
    put(join(outDir, `share/icons/hicolor/${size}x${size}/apps/${config.appId}.png`),
        encodePng(resize(sources.icon, size, size)), written)
  }
  put(join(outDir, `share/applications/${config.appId}.desktop`),
      ['[Desktop Entry]', 'Type=Application', `Name=${config.name}`, `Exec=${exec}`, `Icon=${config.appId}`,
       'Terminal=false', `Categories=${categories}`, ''].join('\n'), written)
  return written
}

/** The Windows .ico, every size it shows. */
export function windowsIcon(config, file, sources = loadSources(config)) {
  const written = []
  put(file, writeIco(ICO_SIZES.map((size) => ({ size, png: encodePng(resize(sources.icon, size, size)) }))), written)
  return written
}

/** The macOS .icns. */
export function macosIcon(config, file, sources = loadSources(config)) {
  const written = []
  const pngs = new Map()
  for (const [, size] of ICNS_TYPES) if (!pngs.has(size)) pngs.set(size, encodePng(resize(sources.icon, size, size)))
  put(file, writeIcns(pngs), written)
  return written
}

// ---- Apple TV and iOS: an asset catalog, compiled by actool ------------------------

const INFO = { author: 'screenkit', version: 1 }
const json = (value) => JSON.stringify(value, null, 2) + '\n'

/** The colour as an asset catalog colour set. */
function colorSet(rgba) {
  const c = (v) => (v / 255).toFixed(3)
  return {
    colors: [{ idiom: 'universal', color: { 'color-space': 'srgb',
               components: { red: c(rgba[0]), green: c(rgba[1]), blue: c(rgba[2]), alpha: '1.000' } } }],
    info: INFO,
  }
}

/**
 * An Assets.xcassets for `platform` ('tvos' or 'ios') at `dir`:
 *   ios   AppIcon (one opaque 1024 icon, as Xcode 14+ takes it)
 *   tvos  "App Icon & Top Shelf Image": the layered icon (a front layer, the
 *         icon on transparency, over a back layer of the colour) at 400x240
 *         (@1x, @2x) and 1280x768 for the App Store, and the top shelf images
 *   both  LaunchBackground (the colour) and LaunchImage, which Info.plist's
 *         UILaunchScreen names
 */
export function appleAssets(config, platform, dir, sources = loadSources(config)) {
  const written = []
  const image = (path, img, opaque) => put(join(dir, path), encodePng(img, { opaque }), written)
  const contents = (path, value) => put(join(dir, path, 'Contents.json'), json(value), written)
  contents('', { info: INFO })
  contents('LaunchBackground.colorset', colorSet(sources.background))

  if (platform === 'ios') {
    image('AppIcon.appiconset/icon-1024.png', opaqueIcon(sources, 1024), true)
    contents('AppIcon.appiconset', {
      images: [{ filename: 'icon-1024.png', idiom: 'universal', platform: 'ios', size: '1024x1024' }], info: INFO,
    })
    // Drawn at its point size in the middle of the screen, on the colour.
    image('LaunchImage.imageset/launch@2x.png', splashImage(sources, 1200, 1200), true)
    contents('LaunchImage.imageset', {
      images: [{ idiom: 'universal', scale: '1x' }, { idiom: 'universal', filename: 'launch@2x.png', scale: '2x' },
               { idiom: 'universal', scale: '3x' }], info: INFO,
    })
    return written
  }

  const brand = 'App Icon & Top Shelf Image.brandassets'
  const stack = (name, sizes) => {
    const base = `${brand}/${name}.imagestack`
    contents(base, { info: INFO, layers: [{ filename: 'Front.imagestacklayer' }, { filename: 'Back.imagestacklayer' }] })
    for (const layer of ['Front', 'Back']) {
      contents(`${base}/${layer}.imagestacklayer`, { info: INFO })
      const images = sizes.map(([w, h, scale]) => {
        const file = `${layer.toLowerCase()}${scale === '1x' ? '' : '@' + scale}.png`
        const img = layer === 'Back'
          ? createImage(w, h, sources.background)
          : contain(sources.foreground || sources.icon, w, h, { scale: 0.7 })
        image(`${base}/${layer}.imagestacklayer/Content.imageset/${file}`, img, layer === 'Back')
        return { idiom: 'tv', filename: file, scale }
      })
      contents(`${base}/${layer}.imagestacklayer/Content.imageset`, { images, info: INFO })
    }
  }
  stack('App Icon', [[400, 240, '1x'], [800, 480, '2x']])
  stack('App Icon - App Store', [[1280, 768, '1x']])
  const shelf = (name, w, h) => {
    const set = `${brand}/${name}.imageset`
    image(`${set}/shelf.png`, splashImage(sources, w, h), true)
    image(`${set}/shelf@2x.png`, splashImage(sources, w * 2, h * 2), true)
    contents(set, { images: [{ idiom: 'tv', filename: 'shelf.png', scale: '1x' },
                             { idiom: 'tv', filename: 'shelf@2x.png', scale: '2x' }], info: INFO })
  }
  shelf('Top Shelf Image', 1920, 720)
  shelf('Top Shelf Image Wide', 2320, 720)
  contents(brand, {
    assets: [
      { filename: 'App Icon - App Store.imagestack', idiom: 'tv', role: 'primary-app-icon', size: '1280x768' },
      { filename: 'App Icon.imagestack', idiom: 'tv', role: 'primary-app-icon', size: '400x240' },
      { filename: 'Top Shelf Image Wide.imageset', idiom: 'tv', role: 'top-shelf-image-wide', size: '2320x720' },
      { filename: 'Top Shelf Image.imageset', idiom: 'tv', role: 'top-shelf-image', size: '1920x720' },
    ],
    info: INFO,
  })
  image('LaunchImage.imageset/launch.png', splashImage(sources, 1920, 1080), true)
  contents('LaunchImage.imageset', {
    images: [{ idiom: 'tv', filename: 'launch.png', scale: '1x' }], info: INFO,
  })
  return written
}
