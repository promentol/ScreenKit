// Copyright (c) ScreenKit contributors. MIT.
//
// ScreenKit Go's view of the network: the dev servers a platform browser found
// (`_screenkit._tcp`, advertised by @screenkit/vite-plugin's discovery.js), and
// who this device is. Filled by runtime/dev/apple/Discovery.mm (dns_sd) and
// runtime/dev/android (NsdManager); read by the launcher through
// `__screenkit.dev.servers()`.
#pragma once

#include <map>
#include <mutex>
#include <string>
#include <utility>
#include <vector>

namespace screenkit {

/// A dev server found on the LAN.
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

}  // namespace screenkit
