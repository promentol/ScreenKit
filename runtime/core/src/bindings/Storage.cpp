// Copyright (c) ScreenKit contributors. MIT.
#include "Storage.h"

#include <string>

#include "StorageBackend.h"

namespace jsi = facebook::jsi;

namespace screenkit {

namespace {

void setFunction(jsi::Runtime& rt, jsi::Object& target, const char* name, unsigned params,
                 jsi::HostFunctionType body) {
  target.setProperty(rt, name,
                     jsi::Function::createFromHostFunction(rt, jsi::PropNameID::forAscii(rt, name), params,
                                                           std::move(body)));
}

std::string scopeArg(jsi::Runtime& rt, const jsi::Value* args, size_t count, const char* fn) {
  if (count < 1 || !args[0].isString()) {
    throw jsi::JSError(rt, std::string("__screenkit.storage.") + fn + " requires a scope");
  }
  std::string scope = args[0].getString(rt).utf8(rt);
  if (scope.empty() || scope.size() > 200) {
    throw jsi::JSError(rt, std::string("__screenkit.storage.") + fn + ": the scope must be 1 to 200 characters");
  }
  for (char c : scope) {
    const bool ok = (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9') || c == '.' ||
                    c == '_' || c == '-';
    if (!ok) throw jsi::JSError(rt, std::string("__screenkit.storage.") + fn + ": the scope may only hold A-Z a-z 0-9 . _ -");
  }
  if (scope == "." || scope == "..") throw jsi::JSError(rt, "__screenkit.storage: not a scope: " + scope);
  return scope;
}

}  // namespace

void installStorage(jsi::Runtime& runtime) {
  jsi::Object api(runtime);
  setFunction(runtime, api, "load", 1,
              [](jsi::Runtime& rt, const jsi::Value&, const jsi::Value* args, size_t count) -> jsi::Value {
                auto value = storage::load(scopeArg(rt, args, count, "load"));
                if (!value) return jsi::Value::null();
                return jsi::String::createFromUtf8(rt, *value);
              });
  setFunction(runtime, api, "save", 2,
              [](jsi::Runtime& rt, const jsi::Value&, const jsi::Value* args, size_t count) -> jsi::Value {
                const std::string scope = scopeArg(rt, args, count, "save");
                if (count < 2 || !args[1].isString()) {
                  throw jsi::JSError(rt, "__screenkit.storage.save requires a string");
                }
                std::string error;
                if (!storage::save(scope, args[1].getString(rt).utf8(rt), error)) {
                  throw jsi::JSError(rt, "__screenkit.storage.save: " + error);
                }
                return jsi::Value::undefined();
              });
  setFunction(runtime, api, "remove", 1,
              [](jsi::Runtime& rt, const jsi::Value&, const jsi::Value* args, size_t count) -> jsi::Value {
                storage::remove(scopeArg(rt, args, count, "remove"));
                return jsi::Value::undefined();
              });
  setFunction(runtime, api, "quota", 0,
              [](jsi::Runtime&, const jsi::Value&, const jsi::Value*, size_t) -> jsi::Value {
                return jsi::Value(storage::quota());
              });
  setFunction(runtime, api, "where", 0,
              [](jsi::Runtime& rt, const jsi::Value&, const jsi::Value*, size_t) -> jsi::Value {
                return jsi::String::createFromUtf8(rt, storage::where());
              });
  runtime.global().getPropertyAsObject(runtime, "__screenkit").setProperty(runtime, "storage", api);
}

}  // namespace screenkit
