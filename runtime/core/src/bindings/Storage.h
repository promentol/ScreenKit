// Copyright (c) ScreenKit contributors. MIT.
//
// `__screenkit.storage`: where localStorage persists. The Storage interface is
// JavaScript (runtime/js/dom-shim.js, "Storage"); this is the one thing it
// cannot do itself -- keep a string past the process.
//
//   load(scope) -> string | null     the saved store, or null when there is none
//   save(scope, string)              throws when the platform refuses the write
//   remove(scope)
//   quota() -> number                the most characters a store may hold here
//   where() -> string                the backend, for diagnostics
//
// `scope` names one app's store: the `id` its package manifest carries
// (`screenkit bundle` writes it from package.json's name). Only [A-Za-z0-9._-]
// reach a backend; anything else is refused.
//
// Backends:
//   Apple (tvOS, macOS)  NSUserDefaults, one key per scope. A tvOS app has no
//                        persistent files of its own (only caches the system may
//                        purge), and NSUserDefaults is what survives.
//   everywhere else      a file per scope under SDL_GetPrefPath("ScreenKit",
//                        "localStorage"): the app's private files on Android,
//                        $XDG_DATA_HOME on Linux. Written to a temporary file and
//                        renamed, so a crash leaves the old store, not half a new one.
//   SCREENKIT_STORAGE_DIR, when set, forces the file backend into that directory
//   (the test suite's isolation).
#pragma once

#include <jsi/jsi.h>

namespace screenkit {

/// `__screenkit` must already exist (installHostIO). JS thread only.
void installStorage(facebook::jsi::Runtime& runtime);

}  // namespace screenkit
