// Copyright (c) ScreenKit contributors. MIT.
//
// Remote, keyboard and gamepad input: SDL events in, DOM keydown / keyup out.
//
// One path for every platform, because SDL already normalises the hardware:
//
//   tvOS Siri Remote     SDL_HINT_TV_REMOTE_AS_JOYSTICK=0 makes UIKit presses
//   Android TV remote    keyboard events: arrows, Return (select / D-pad centre),
//                        Escape (tvOS Menu), AC Back (Android Back), media keys
//   macOS / Linux        a keyboard is a keyboard
//   game controllers     SDL gamepad events -- the usual input on embedded Linux
//                        (Batocera) and a common one on Apple TV and Android
//
// Each becomes one `KeyEvent` shaped like a DOM KeyboardEvent -- `key`, `code`
// and the legacy `keyCode` TV frameworks still key on (Blits: 37-40 arrows,
// 13 enter, 8 back) -- and is dispatched in JS by the DOM shim's
// `__screenkitKey` hook. Mapping lives here because it is a table over SDL's
// enums; the DOM event itself is built in JS, where the rest of the DOM is.
//
// Gamepads also reach the page as the W3C Gamepad API. The router keeps the
// process's GamepadRegistry (core/src/input/Gamepads.h) current -- a pad it
// opens is connected there, and `tick` polls every pad's state -- and fires
// `gamepadconnected` / `gamepaddisconnected` through the shim's
// `__screenkitGamepad` hook. Once the app calls `navigator.getGamepads()` the
// gamepads are its own: from then on gamepad buttons and sticks make no keys,
// and the keys they were holding are released. Keyboards and remotes are
// unaffected.
//
// A host's whole integration is three calls:
//
//   InputRouter::configureHints();                  // before SDL_Init
//   SDL_Init(SDL_INIT_VIDEO | InputRouter::requiredSubsystems());
//   InputRouter input(runtime);
//   ... for each event:  if (input.handleEvent(event)) continue;
//   ... once per frame:  input.tick(SDL_GetTicksNS());
#pragma once

#include <cstdint>
#include <memory>
#include <string>
#include <unordered_map>
#include <vector>

#include <SDL3/SDL_events.h>
#include <SDL3/SDL_gamepad.h>
#include <SDL3/SDL_init.h>

namespace screenkit {

class FocusTarget;
class Runtime;
struct GamepadConnection;

/// A key press as the DOM describes it.
struct KeyEvent {
  bool down = true;       // keydown or keyup
  bool repeat = false;
  std::string key;        // UI Events `key`: "ArrowUp", "Enter", "a", "A"
  std::string code;       // UI Events `code`: "ArrowUp", "KeyA", "BrowserBack"
  int keyCode = 0;        // legacy `keyCode` / `which`
  unsigned modifiers = 0; // kShift | kControl | kAlt | kMeta

  static constexpr unsigned kShift = 1;
  static constexpr unsigned kControl = 2;
  static constexpr unsigned kAlt = 4;
  static constexpr unsigned kMeta = 8;
};

/// The "back" every platform's remote has -- Android Back, the tvOS Menu
/// button, a gamepad's B -- as one event. `key` and `code` are the UI Events
/// names; `keyCode` 8 is the TV convention Lightning and Blits map to back.
/// A mouse, touch or wheel event on its way to the page (`__screenkitPointer`
/// in the DOM shim, which maps it into page pixels and fires the DOM's
/// pointer, mouse, touch and wheel events). Positions are in the window's
/// coordinates, in points, with the window's size beside them: the shim knows
/// the drawable and how it is placed in the window, the router does not.
struct PointerInput {
  enum class Kind { Mouse, Touch };
  Kind kind = Kind::Mouse;
  /// "down", "up", "move", "cancel", "wheel", or "leave" (the mouse left the window).
  std::string type;
  /// The DOM pointerId: 1 for the mouse, 2 and up for fingers.
  int pointerId = 1;
  bool primary = true;
  float x = 0, y = 0;
  float windowWidth = 0, windowHeight = 0;
  /// The DOM `button` (0 main, 1 middle, 2 secondary, 3 back, 4 forward), -1 for a move.
  int button = -1;
  /// The DOM `buttons` mask after the event.
  unsigned buttons = 0;
  unsigned modifiers = 0;  // KeyEvent::kShift | kControl | kAlt | kMeta
  /// A move's distance since the last one; a wheel's scroll, in pixels.
  float deltaX = 0, deltaY = 0;
  float pressure = 0;
  /// 2 for the second press of a double click.
  int clicks = 0;
};

/// Queue `input` on `runtime`'s JS thread as a `__screenkitPointer` call, unless
/// the runtime is paused (then, as for a key, it is dropped). What the router
/// does for its own targets, and what an embedding page's `<iframe>` binding
/// does to forward a press into the instance under it.
void deliverPointerTo(const std::shared_ptr<Runtime>& runtime, const PointerInput& input, bool logInput = false);

KeyEvent backKeyEvent(bool down);

/// Keyboard (and remote-as-keyboard) event -> DOM key. False only for a
/// scancode that names no key at all.
bool keyEventFromKeyboard(const SDL_KeyboardEvent& event, KeyEvent& out);

/// Gamepad button -> DOM key. False for buttons that mean nothing to a TV UI.
bool keyEventFromGamepadButton(SDL_GamepadButton button, bool down, KeyEvent& out);

/// Routes SDL input events to a runtime's JS thread. Main thread only.
class InputRouter {
 public:
  explicit InputRouter(std::shared_ptr<Runtime> runtime);
  ~InputRouter();

  InputRouter(const InputRouter&) = delete;
  InputRouter& operator=(const InputRouter&) = delete;

  /// Input follows focus (`Architecture.md` 5.1): keys go to the focused
  /// browsing context and to nothing else. Null in the target means the runtime
  /// this router was built with -- an unfocused tree, or a child that has just
  /// been terminated.
  ///
  /// A switch releases whatever keys were held, the way a gamepad disconnecting
  /// mid-press does, so no context is left with a key down it will never see go
  /// up. Main thread.
  void setFocusTarget(std::shared_ptr<FocusTarget> focus);

  /// Remotes as keys (see the header comment). Set before SDL_Init.
  static void configureHints();

  /// The SDL subsystems input needs beyond events: gamepads.
  static SDL_InitFlags requiredSubsystems() { return SDL_INIT_GAMEPAD; }

  /// Handles a keyboard, gamepad-button, gamepad-axis or gamepad hot-plug
  /// event, or a mouse, wheel or touch event. Returns true when the event was
  /// one of those.
  bool handleEvent(const SDL_Event& event);

  /// Once per frame, before the runtime's frame: polls the gamepads the Gamepad
  /// API reads, and repeats held gamepad keys, which SDL does not repeat itself
  /// (a keyboard's repeat comes from the OS).
  void tick(std::uint64_t nowNs);

  /// Delay before a held gamepad key repeats, and the interval after.
  static constexpr std::uint64_t kRepeatDelayNs = 400'000'000;
  static constexpr std::uint64_t kRepeatIntervalNs = 80'000'000;

 private:
  struct Held {
    KeyEvent event;
    std::uint64_t nextRepeatNs = 0;
  };

  void deliver(const KeyEvent& event, const std::string& source);
  /// ...to one runtime by name, which a release held over a focus switch needs:
  /// it belongs to the context that was holding the key, not to whoever has
  /// focus by the time it can be sent.
  void deliverTo(const std::shared_ptr<Runtime>& runtime, const KeyEvent& event, const std::string& source);
  /// The runtime input goes to now: the focused one, or the host's own.
  const std::shared_ptr<Runtime>& target() const;
  /// Adopt a focus switch, releasing the keys the outgoing context was holding.
  void followFocus();
  void press(const std::string& id, KeyEvent event, std::uint64_t nowNs);
  void release(const std::string& id);
  void handleAxis(const SDL_GamepadAxisEvent& event);
  /// True once the app has claimed the gamepads, releasing whatever gamepad
  /// keys are still held the first time it is seen.
  bool gamepadsClaimed();
  /// Fire `type` (gamepadconnected / gamepaddisconnected) at window. A task
  /// like a key's, but never dropped for a pause: a connection is a fact the
  /// page needs after it resumes.
  void deliverGamepad(const char* type, const GamepadConnection& connection);

  /// Mouse, wheel and touch: SDL's events turned into PointerInput.
  bool handlePointer(const SDL_Event& event);
  /// A task on the focused runtime, dropped while it is paused, as a key is.
  void deliverPointer(const PointerInput& input);
  /// Moves are coalesced to one per pointer per frame, as a browser does, and
  /// sent before any press or release so the order holds.
  void flushMoves();

  // The mouse move waiting for the frame, and each finger's.
  bool mouseMovePending_ = false;
  PointerInput mouseMove_;
  struct Finger {
    int pointerId = 0;
    bool movePending = false;
    PointerInput move;
  };
  std::unordered_map<std::uint64_t, Finger> fingers_;  // by SDL_FingerID
  int nextPointerId_ = 2;
  /// Pointer input while an `<iframe>` instance has focus: whether the mouse is
  /// over it, and whether a press began in it (then it keeps the pointer until
  /// every button is up, wherever the mouse goes).
  bool overInstance_ = false;
  bool pressInInstance_ = false;
  /// The instance a press outside it gave focus back from: until the page has
  /// actually taken focus (a task on its thread), its input goes to the page.
  std::weak_ptr<Runtime> givenBack_;
  std::uint64_t givenBackGeneration_ = 0;

  std::shared_ptr<Runtime> runtime_;
  /// Where focus is, shared with the instance binding that moves it, and the
  /// generation this router has already adopted.
  std::shared_ptr<FocusTarget> focus_;
  std::shared_ptr<Runtime> focused_;
  std::uint64_t focusGeneration_ = 0;
  // SCREENKIT_LOG_INPUT=1: log every key event with where it came from. The
  // way to see what a remote or controller actually sends on a device.
  bool logInput_ = false;
  std::unordered_map<SDL_JoystickID, SDL_Gamepad*> gamepads_;
  // Gamepad-generated keys currently held, by "<gamepad>:<source>", so a
  // release, a disconnect or a stick returning to centre can end exactly them.
  std::unordered_map<std::string, Held> held_;
  /// Keys still down when focus left a context. The context is frozen by then,
  /// so a keyup sent now is dropped at the gate -- these wait for it to run
  /// again, which is the same answer `gamepadsClaimed` gives for a paused page.
  struct PendingRelease {
    std::weak_ptr<Runtime> runtime;
    KeyEvent event;
    std::string why;
  };
  std::vector<PendingRelease> pendingReleases_;
  // The claim has been seen and logged.
  bool claimSeen_ = false;
};

}  // namespace screenkit
