# The vendored audio decoders (dr_wav, dr_mp3, stb_vorbis), as an imported
# header target -- and the check that they are still the files that were
# pinned. The pin and the comparison live in tools/vendor/audio-decoders.sh,
# exactly as HttplibVendored.cmake defers to tools/vendor/httplib.sh.
get_filename_component(SCREENKIT_RUNTIME_DIR "${CMAKE_CURRENT_LIST_DIR}/.." ABSOLUTE)
set(SCREENKIT_AUDIO_DECODERS_SCRIPT "${SCREENKIT_RUNTIME_DIR}/../tools/vendor/audio-decoders.sh")

execute_process(
  COMMAND sh "${SCREENKIT_AUDIO_DECODERS_SCRIPT}" --check
  RESULT_VARIABLE _audio_rc
  OUTPUT_VARIABLE _audio_out
  ERROR_VARIABLE _audio_err)
if(NOT _audio_rc EQUAL 0)
  message(FATAL_ERROR
    "the vendored audio decoders are not what tools/vendor/audio-decoders.sh pinned:\n"
    "${_audio_err}${_audio_out}"
    "  Vendored code is never hand-edited.\n"
    "  Run: sh tools/vendor/audio-decoders.sh")
endif()

set_property(DIRECTORY APPEND PROPERTY CMAKE_CONFIGURE_DEPENDS
             "${SCREENKIT_RUNTIME_DIR}/third_party/dr_libs/dr_wav.h"
             "${SCREENKIT_RUNTIME_DIR}/third_party/dr_libs/dr_mp3.h"
             "${SCREENKIT_RUNTIME_DIR}/third_party/stb_vorbis/stb_vorbis.c"
             "${SCREENKIT_AUDIO_DECODERS_SCRIPT}")

if(NOT TARGET screenkit::audio-decoders-headers)
  add_library(screenkit::audio-decoders-headers INTERFACE IMPORTED GLOBAL)
  set_target_properties(screenkit::audio-decoders-headers PROPERTIES
    INTERFACE_INCLUDE_DIRECTORIES
      "${SCREENKIT_RUNTIME_DIR}/third_party/dr_libs;${SCREENKIT_RUNTIME_DIR}/third_party/stb_vorbis")
endif()
string(STRIP "${_audio_out}" _audio_out)
message(STATUS "${_audio_out}")
