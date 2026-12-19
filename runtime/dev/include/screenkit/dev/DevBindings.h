// Copyright (c) ScreenKit contributors. MIT.
#pragma once

#include <memory>

#include <screenkit/Runtime.h>
#include <screenkit/dev/DevSession.h>

namespace screenkit {

/// `__screenkit.dev`, as a RuntimeConfig extension, for a runtime run against a
/// dev server or as ScreenKit Go's launcher:
///
///   serverUrl                 the dev server, the document's location (absent in the launcher)
///   evaluate(source, url)     evaluate source the dev server transformed, as a
///                             script named `url` -- how Vite's ModuleRunner runs
///                             a module here without JS `eval` or `Function`
///   restart()                 ask the host for a fresh runtime in the same window
///   open(url)                 run another dev server in this window
///   home(), hasLauncher       back to ScreenKit Go's launcher, when there is one
///   servers(), device         what the LAN browser found; who this device is
///   cached(key) / cache(key, value) / forget(key)
///                             a string store that outlives this runtime
///
///   config.extensions.push_back(devBindings(session));
RuntimeExtension devBindings(std::shared_ptr<DevSession> session);

}  // namespace screenkit
