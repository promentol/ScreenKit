#!/usr/bin/env node
// screenkit -- the ScreenKit command line.
//
//   screenkit init          add ScreenKit to an existing app
//   screenkit dev           the app's dev server, live in a ScreenKit window
//   screenkit build         the app's bundler + its ScreenKit config -> app.skpkg
//   screenkit run <platform> build, then run it: a ScreenKit window, a simulator or a device
//   screenkit prebuild      the app's Xcode project for tvOS or iOS
//   screenkit open          that project in Xcode
//   screenkit doctor        check everything the others need
//   screenkit bundle        pack a finished build into a .skpkg
//
// Every command but `bundle` works through the bundler the project already uses
// (src/bundlers/); none of them brings a bundler of its own.

import { isReported } from '../src/errors.js'

const COMMANDS = {
  init: () => import('../src/commands/init.js'),
  dev: () => import('../src/commands/dev.js'),
  build: () => import('../src/commands/build.js'),
  run: () => import('../src/commands/run.js'),
  prebuild: () => import('../src/commands/prebuild.js'),
  open: () => import('../src/commands/open.js'),
  doctor: () => import('../src/commands/doctor.js'),
  bundle: () => import('../src/commands/bundle.js'),
}

const USAGE = `usage: screenkit <command> [options]

  init           add ScreenKit to an existing app (config, scripts, .gitignore)
  dev            the app's dev server + a ScreenKit window running it live
  build          build with the app's bundler and pack app.skpkg (build <platform>: the native app)
  run <platform> build, then run it: macos in a window; tvos, ios in a simulator or on a device
  prebuild <p>   write the app's Xcode project (tvos, ios), generated from package.json
  open <p>       open that project in Xcode (tvos, ios)
  doctor         check the app, its bundler, hermesc and the host
  bundle [dist]  pack a finished ScreenKit build into a .skpkg

  screenkit <command> --help   for a command's options`

const [command, ...args] = process.argv.slice(2)
if (!command || command === '--help' || command === '-h' || command === 'help') {
  console.log(USAGE)
  process.exit(command ? 0 : 2)
}
if (!COMMANDS[command]) {
  console.error(`screenkit: unknown command "${command}"`)
  console.error(USAGE)
  process.exit(2)
}

try {
  const { run } = await COMMANDS[command]()
  process.exitCode = await run(args)
} catch (err) {
  if (!isReported(err)) throw err
  console.error(`screenkit ${command}: ${err.message}`)
  if (err.exitCode === 2) console.error(`(screenkit ${command} --help for its options)`)
  process.exitCode = err.exitCode ?? 1
}
