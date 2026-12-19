// Copyright (c) ScreenKit contributors. MIT.
//
// The development session: what a host shares with the runtimes it runs while
// developing -- `screenkit-host --window --dev <url>` (which `screenkit dev`
// starts) and ScreenKit Go, the launcher that finds dev servers and runs them.
// Architecture.md 6.2-6.4.
//
// A runtime given one gets `__screenkit.dev` (core/src/bindings/Dev.h): evaluate
// source the dev server transformed, ask the host for another session, and a
// module cache that outlives the runtime. Without one -- every release host,
// every package run -- none of that exists, and nothing reachable from JS can
// add it.
//
// The session outlives each runtime. The host runs one runtime at a time in the
// same window and switches when JS asks: a restart (a full reload), another dev
// server (the launcher opened one), or home (back to the launcher).
#pragma once

#include <map>
#include <memory>
#include <mutex>
#include <optional>
#include <string>
#include <unordered_map>
#include <vector>

namespace screenkit {

/// What the host runs next.
struct LaunchRequest {
  enum class Kind {
    Restart,   // the current target again, in a fresh runtime
    Dev,       // the development client against `url`
    Launcher,  // ScreenKit Go's launcher
  };
  Kind kind = Kind::Restart;
  std::string url;
};

/// A dev server found on the LAN (`_screenkit._tcp`, advertised by
/// @screenkit/vite-plugin's discovery.js).
struct DevServer {
  std::string name;  // the service instance name, unique on the LAN
  std::string url;   // what to open: the TXT `url`, else http://host:port/path
  std::string host;
  int port = 0;
  std::map<std::string, std::string> txt;
};

/// The dev servers a platform browser has found, kept current by it from its
/// own thread and read by the launcher's runtime. Outlives every session.
class ServerDirectory {
 public:
  void put(DevServer server) {
    std::lock_guard<std::mutex> lock(mutex_);
    for (DevServer& known : servers_) {
      if (known.name == server.name) {
        known = std::move(server);
        return;
      }
    }
    servers_.push_back(std::move(server));
  }
  void remove(const std::string& name) {
    std::lock_guard<std::mutex> lock(mutex_);
    for (auto it = servers_.begin(); it != servers_.end(); ++it) {
      if (it->name == name) {
        servers_.erase(it);
        return;
      }
    }
  }
  std::vector<DevServer> list() const {
    std::lock_guard<std::mutex> lock(mutex_);
    return servers_;
  }

 private:
  mutable std::mutex mutex_;
  std::vector<DevServer> servers_;
};

/// Who this device is, as the launcher and a dev server's lobby show it.
struct DeviceInfo {
  std::string id;        // stable for this install
  std::string name;      // "Living Room TV", the Mac's name
  std::string platform;  // "android", "tvos", "macos"
};

class DevSession {
 public:
  /// `serverUrl` is the dev server the first session runs against, or empty
  /// when it starts in the launcher. `hasLauncher`: whether `home()` has
  /// anywhere to go.
  explicit DevSession(std::string serverUrl, bool hasLauncher = false)
      : serverUrl_(std::move(serverUrl)), hasLauncher_(hasLauncher) {}

  /// The dev server the current session runs against, e.g.
  /// "http://localhost:5173/" -- the document's location. Empty in the launcher.
  std::string serverUrl() const {
    std::lock_guard<std::mutex> lock(mutex_);
    return serverUrl_;
  }
  void setServerUrl(std::string url) {
    std::lock_guard<std::mutex> lock(mutex_);
    serverUrl_ = std::move(url);
  }
  bool hasLauncher() const { return hasLauncher_; }

  /// What the platform's browser has found; null where nothing browses.
  void setDirectory(std::shared_ptr<ServerDirectory> directory) { directory_ = std::move(directory); }
  const std::shared_ptr<ServerDirectory>& directory() const { return directory_; }
  void setDevice(DeviceInfo device) { device_ = std::move(device); }
  const DeviceInfo& device() const { return device_; }

  /// JS asks; the host's loop takes the latest request once, between frames.
  void request(LaunchRequest next) {
    std::lock_guard<std::mutex> lock(mutex_);
    request_ = std::move(next);
  }
  void requestRestart() { request({LaunchRequest::Kind::Restart, {}}); }
  std::optional<LaunchRequest> takeRequest() {
    std::lock_guard<std::mutex> lock(mutex_);
    std::optional<LaunchRequest> taken = std::move(request_);
    request_.reset();
    return taken;
  }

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
  /// A different server's modules are not this one's: opening another server
  /// starts the cache over.
  void clearCache() {
    std::lock_guard<std::mutex> lock(mutex_);
    cache_.clear();
  }

 private:
  mutable std::mutex mutex_;
  std::string serverUrl_;
  const bool hasLauncher_;
  std::shared_ptr<ServerDirectory> directory_;
  DeviceInfo device_;
  std::optional<LaunchRequest> request_;
  std::unordered_map<std::string, std::string> cache_;
};

}  // namespace screenkit
