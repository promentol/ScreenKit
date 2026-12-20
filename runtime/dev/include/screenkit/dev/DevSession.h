// Copyright (c) ScreenKit contributors. MIT.
//
// The development session: what a host shares with the runtimes it runs while
// developing -- `screenkit-host --window --dev <url>` (which `screenkit dev`
// starts) and ScreenKit Go, the launcher that finds dev servers and runs them.
// Architecture.md 6.2-6.4.
//
// runtime/dev is a library of its own, built only with SCREENKIT_DEV_CLIENT:
// the core runtime has no dev code at all. A host that links it hands a
// runtime `devBindings(session)` (DevBindings.h) as a RuntimeConfig extension,
// and that runtime gets `__screenkit.dev` -- evaluate source the dev server
// transformed, ask for another session, and a module cache that outlives the
// runtime. Without it -- every release host, every package run -- none of that
// exists, and nothing reachable from JS can add it.
//
// Switching sessions is the core's (screenkit/Launch.h): `restart()`, `open()`
// and `home()` are requests on the host's LaunchController, the same queue an
// over-the-air update will use.
#pragma once

#include <memory>
#include <mutex>
#include <optional>
#include <string>
#include <unordered_map>
#include <utility>

#include <screenkit/Launch.h>
#include <screenkit/dev/Discovery.h>

namespace screenkit {

class DevSession {
 public:
  /// `launch` is the host's queue. `serverUrl` is the dev server the first
  /// session runs against, or empty when it starts in the launcher.
  /// `hasLauncher`: whether `home()` has anywhere to go.
  DevSession(std::shared_ptr<LaunchController> launch, std::string serverUrl, bool hasLauncher = false)
      : launch_(std::move(launch)), hasLauncher_(hasLauncher) {
    enter(std::move(serverUrl));
  }

  const std::shared_ptr<LaunchController>& launch() const { return launch_; }

  /// The dev server the current session runs against, e.g.
  /// "http://localhost:5173/" -- the document's location. Empty in the launcher.
  std::string serverUrl() const {
    std::lock_guard<std::mutex> lock(mutex_);
    return serverUrl_;
  }
  bool hasLauncher() const { return hasLauncher_; }

  /// What the platform's browser has found; null where nothing browses.
  void setDirectory(std::shared_ptr<ServerDirectory> directory) { directory_ = std::move(directory); }
  const std::shared_ptr<ServerDirectory>& directory() const { return directory_; }
  void setDevice(DeviceInfo device) { device_ = std::move(device); }
  const DeviceInfo& device() const { return device_; }

  /// What the dev server delivered for a module, kept across restarts. Opaque to
  /// native code: the dev client stores and reads back its own JSON.
  std::optional<std::string> cached(const std::string& key) const {
    std::lock_guard<std::mutex> lock(mutex_);
    auto it = cache_.find(key);
    if (it == cache_.end()) return std::nullopt;
    return it->second;
  }
  void cache(const std::string& key, std::string value) {
    std::lock_guard<std::mutex> lock(mutex_);
    cache_[key] = std::move(value);
  }
  void forget(const std::string& key) {
    std::lock_guard<std::mutex> lock(mutex_);
    cache_.erase(key);
  }
  /// A session starts: against `serverUrl`, or in the launcher when it is empty.
  /// A different server's modules are not this one's, so opening another server
  /// starts the cache over; the launcher in between keeps it.
  void enter(std::string serverUrl) {
    std::lock_guard<std::mutex> lock(mutex_);
    if (!serverUrl.empty() && serverUrl != cacheServer_) {
      cache_.clear();
      cacheServer_ = serverUrl;
    }
    serverUrl_ = std::move(serverUrl);
  }

 private:
  const std::shared_ptr<LaunchController> launch_;
  mutable std::mutex mutex_;
  std::string serverUrl_;
  std::string cacheServer_;  // whose modules cache_ holds
  const bool hasLauncher_;
  std::shared_ptr<ServerDirectory> directory_;
  DeviceInfo device_;
  std::unordered_map<std::string, std::string> cache_;
};

}  // namespace screenkit
