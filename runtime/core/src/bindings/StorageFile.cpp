// Copyright (c) ScreenKit contributors. MIT.
//
// The file backend of `__screenkit.storage`: one file per scope under SDL's
// per-app preferences directory, or SCREENKIT_STORAGE_DIR. On Apple it serves
// only when SCREENKIT_STORAGE_DIR is set; NSUserDefaults is the default there
// (StorageApple.mm).
#include <cstdio>
#include <cstdlib>
#include <fstream>
#include <sstream>
#include <string>

#include <SDL3/SDL.h>

#include "StorageBackend.h"

namespace screenkit::storage::file {

std::string directory() {
  const char* forced = std::getenv("SCREENKIT_STORAGE_DIR");
  if (forced != nullptr && *forced != '\0') {
    std::string dir = forced;
    if (dir.back() != '/') dir += '/';
    SDL_CreateDirectory(dir.c_str());
    return dir;
  }
  char* pref = SDL_GetPrefPath("ScreenKit", "localStorage");
  if (pref == nullptr) return std::string();
  std::string dir = pref;
  SDL_free(pref);
  return dir;
}

bool forced() {
  const char* dir = std::getenv("SCREENKIT_STORAGE_DIR");
  return dir != nullptr && *dir != '\0';
}

std::optional<std::string> load(const std::string& scope) {
  const std::string dir = directory();
  if (dir.empty()) return std::nullopt;
  std::ifstream in(dir + scope + ".json", std::ios::binary);
  if (!in) return std::nullopt;
  std::ostringstream text;
  text << in.rdbuf();
  return text.str();
}

bool save(const std::string& scope, const std::string& value, std::string& error) {
  const std::string dir = directory();
  if (dir.empty()) {
    error = std::string("no storage directory: ") + SDL_GetError();
    return false;
  }
  const std::string path = dir + scope + ".json";
  const std::string temp = path + ".tmp";
  {
    std::ofstream out(temp, std::ios::binary | std::ios::trunc);
    out << value;
    out.flush();
    if (!out) {
      error = "could not write " + temp;
      return false;
    }
  }
  if (std::rename(temp.c_str(), path.c_str()) != 0) {
    error = "could not replace " + path;
    std::remove(temp.c_str());
    return false;
  }
  return true;
}

void remove(const std::string& scope) {
  const std::string dir = directory();
  if (!dir.empty()) std::remove((dir + scope + ".json").c_str());
}

}  // namespace screenkit::storage::file

#if !defined(__APPLE__)
namespace screenkit::storage {
std::optional<std::string> load(const std::string& scope) { return file::load(scope); }
bool save(const std::string& scope, const std::string& value, std::string& error) {
  return file::save(scope, value, error);
}
void remove(const std::string& scope) { file::remove(scope); }
// A browser's localStorage quota, in characters.
double quota() { return 5.0 * 1024 * 1024; }
std::string where() { return file::forced() ? "file (SCREENKIT_STORAGE_DIR)" : "file"; }
}  // namespace screenkit::storage
#endif
