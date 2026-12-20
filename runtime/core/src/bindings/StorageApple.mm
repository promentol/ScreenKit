// Copyright (c) ScreenKit contributors. MIT.
//
// The Apple backend of `__screenkit.storage`: NSUserDefaults, one string per
// scope under "ScreenKit.localStorage.<scope>". A tvOS app's only files are
// caches the system may purge; the defaults database is what persists. Its
// size on tvOS is limited (the quota below is conservative), so a store is
// capped well under a browser's 5 MB there.
#import <Foundation/Foundation.h>
#include <TargetConditionals.h>

#include "StorageBackend.h"

namespace screenkit::storage {

namespace file {
bool forced();
std::optional<std::string> load(const std::string& scope);
bool save(const std::string& scope, const std::string& value, std::string& error);
void remove(const std::string& scope);
}  // namespace file

namespace {
NSString* key(const std::string& scope) {
  return [NSString stringWithFormat:@"ScreenKit.localStorage.%s", scope.c_str()];
}
}  // namespace

std::optional<std::string> load(const std::string& scope) {
  if (file::forced()) return file::load(scope);
  @autoreleasepool {
    NSString* value = [[NSUserDefaults standardUserDefaults] stringForKey:key(scope)];
    if (value == nil) return std::nullopt;
    return std::string(value.UTF8String ? value.UTF8String : "");
  }
}

bool save(const std::string& scope, const std::string& value, std::string& error) {
  if (file::forced()) return file::save(scope, value, error);
  @autoreleasepool {
    NSString* text = [[NSString alloc] initWithBytes:value.data() length:value.size() encoding:NSUTF8StringEncoding];
    if (text == nil) {
      error = "the store is not valid UTF-8";
      return false;
    }
    [[NSUserDefaults standardUserDefaults] setObject:text forKey:key(scope)];
    return true;
  }
}

void remove(const std::string& scope) {
  if (file::forced()) return file::remove(scope);
  @autoreleasepool {
    [[NSUserDefaults standardUserDefaults] removeObjectForKey:key(scope)];
  }
}

double quota() {
#if TARGET_OS_TV
  // tvOS limits an app's defaults database; keep each store well inside it.
  return 256.0 * 1024;
#else
  return 5.0 * 1024 * 1024;
#endif
}

std::string where() { return file::forced() ? "file (SCREENKIT_STORAGE_DIR)" : "NSUserDefaults"; }

}  // namespace screenkit::storage
