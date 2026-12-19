// Copyright (c) ScreenKit contributors. MIT.
#pragma once

#include <memory>

#include <jsi/jsi.h>

#include <screenkit/Dev.h>

namespace screenkit {

/// Install `__screenkit.dev` for a runtime run against a dev server:
///
///   serverUrl                 the dev server, the document's location (absent in the launcher)
///   evaluate(source, url)     evaluate source the dev server transformed, as a
///                             script named `url` -- how Vite's ModuleRunner runs
///                             a module here without JS `eval` or `Function`
///   restart()                 ask the host for a fresh runtime in the same window
///   open(url)                 run another dev server in this window
///   home(), hasLauncher       back to ScreenKit Go's launcher, when there is one
///   cached(key) / cache(key, value) / forget(key)
///                             a string store that outlives this runtime
///
/// Only with a DevSession and only in a SCREENKIT_DEV_CLIENT build: a release
/// runtime has no `__screenkit.dev`. Call after installHostIO, on the runtime's
/// thread.
void installDev(facebook::jsi::Runtime& runtime, std::shared_ptr<DevSession> session);

}  // namespace screenkit
