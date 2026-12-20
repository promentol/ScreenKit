// Copyright (c) ScreenKit contributors. MIT.
// The platform half of `__screenkit.storage` (Storage.h).
#pragma once

#include <optional>
#include <string>

namespace screenkit::storage {

std::optional<std::string> load(const std::string& scope);
/// False, with `error`, when the platform refused the write.
bool save(const std::string& scope, const std::string& value, std::string& error);
void remove(const std::string& scope);
double quota();
std::string where();

}  // namespace screenkit::storage
