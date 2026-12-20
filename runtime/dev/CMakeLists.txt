# runtime/dev: the development client, kept out of the core runtime.
#
# Everything here exists only for development -- `screenkit dev` and ScreenKit
# Go -- and is built only with SCREENKIT_DEV_CLIENT, so a release host cannot
# contain it: no `__screenkit.dev`, no evaluating source a server sends, no LAN
# browsing. The core's only part in it is generic: RuntimeConfig::extensions
# (how these bindings reach a runtime) and screenkit/Launch.h (how a host
# switches sessions), both of which an over-the-air updater uses as well.
#
#   include/screenkit/dev/   DevSession, devBindings, the discovery types
#   src/                     `__screenkit.dev`
#   js/dev-client.js         the bundle a dev session runs: Vite's ModuleRunner,
#                            the error overlay, the dev menu, log forwarding
#   apple/                   dns_sd browsing and the device name (macOS, tvOS)
#   android/                 NsdManager browsing (Java) and its JNI half
#
# ScreenKit Go's launcher UI is an ordinary app: apps/screenkit-go.

add_library(screenkit-dev STATIC src/DevBindings.cpp)
target_include_directories(screenkit-dev PUBLIC include)
target_link_libraries(screenkit-dev PUBLIC screenkit-core)
# PUBLIC: a host that links the library compiles its --dev and --go paths in.
target_compile_definitions(screenkit-dev PUBLIC SCREENKIT_DEV_CLIENT=1)

if(APPLE)
  target_sources(screenkit-dev PRIVATE apple/Discovery.mm)
  target_include_directories(screenkit-dev PUBLIC apple)
  target_compile_options(screenkit-dev PRIVATE $<$<COMPILE_LANGUAGE:OBJCXX>:-fobjc-arc>)
  target_link_libraries(screenkit-dev PUBLIC "-framework Foundation")
  if(CMAKE_SYSTEM_NAME MATCHES "tvOS|iOS")
    target_link_libraries(screenkit-dev PUBLIC "-framework UIKit")
  endif()
elseif(ANDROID)
  target_sources(screenkit-dev PRIVATE android/DiscoveryJni.cpp)
  target_include_directories(screenkit-dev PUBLIC android)
endif()

# js/dev-client.js is the bundle a dev session runs in place of a package.
# Compiled like the prelude, beside it, so a syntax error is a build failure.
set(SCREENKIT_DEV_CLIENT_SOURCE "${CMAKE_CURRENT_SOURCE_DIR}/js/dev-client.js")
set(SCREENKIT_DEV_CLIENT_HBC "${CMAKE_BINARY_DIR}/dev-client.hbc")
add_custom_command(
  OUTPUT "${SCREENKIT_DEV_CLIENT_HBC}"
  # -w: it reaches the shim's globals (fetch, document, EventSource), which
  # hermesc cannot see are declared.
  COMMAND "${HERMESC}" -emit-binary -O -Xes6-block-scoping -w
          -out "${SCREENKIT_DEV_CLIENT_HBC}" "${SCREENKIT_DEV_CLIENT_SOURCE}"
  DEPENDS "${SCREENKIT_DEV_CLIENT_SOURCE}"
  COMMENT "compiling the development client with the pinned hermesc"
  VERBATIM)
add_custom_target(screenkit-dev-client ALL DEPENDS "${SCREENKIT_DEV_CLIENT_HBC}")
add_dependencies(screenkit-dev screenkit-dev-client)
