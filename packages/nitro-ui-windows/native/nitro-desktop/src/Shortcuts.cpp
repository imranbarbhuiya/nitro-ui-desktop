#include <NitroDesktop/HybridDesktopShortcuts.hpp>
#include <NitroModules/GlobalErrorHandler.hpp>
#include <NitroModules/WindowsUIThread.hpp>
#include <algorithm>
#include <charconv>
#include <cstdint>
#include <exception>
#include <map>
#include <mutex>
#include <stdexcept>
#include <string_view>
#include <utility>
#include <windows.h>

namespace margelo::nitro::desktop {
namespace {

struct Accelerator {
  UINT modifiers;
  // Zero represents the menu key equivalent "+" which has no fixed key of its own.
  UINT key;
  bool operator==(const Accelerator&) const = default;
};

std::string_view trim(std::string_view text) {
  const auto first = text.find_first_not_of(" \t");
  if (first == std::string_view::npos) return {};
  return text.substr(first, text.find_last_not_of(" \t") - first + 1);
}

UINT virtualKey(std::string_view name) {
  if (name.size() == 1) {
    const char c = name.front();
    if (c >= 'a' && c <= 'z') return 'A' + (c - 'a');
    if (c >= '0' && c <= '9') return c;
  }
  if (name.starts_with('f') && name.size() > 1 && name[1] != '0') {
    unsigned number = 0;
    const auto end = name.data() + name.size();
    const auto result = std::from_chars(name.data() + 1, end, number);
    if (result.ec == std::errc{} && result.ptr == end && number >= 1 && number <= 20) return VK_F1 + number - 1;
  }
  static constexpr std::pair<std::string_view, UINT> keys[] = {
      {"space", VK_SPACE}, {"return", VK_RETURN}, {"enter", VK_RETURN}, {"tab", VK_TAB}, {"escape", VK_ESCAPE},
      {"esc", VK_ESCAPE}, {"backspace", VK_BACK}, {"delete", VK_DELETE}, {"home", VK_HOME}, {"end", VK_END},
      {"pageup", VK_PRIOR}, {"pagedown", VK_NEXT}, {"up", VK_UP}, {"arrowup", VK_UP}, {"down", VK_DOWN},
      {"arrowdown", VK_DOWN}, {"left", VK_LEFT}, {"arrowleft", VK_LEFT}, {"right", VK_RIGHT}, {"arrowright", VK_RIGHT},
      {"-", VK_OEM_MINUS}, {"minus", VK_OEM_MINUS}, {"=", VK_OEM_PLUS}, {"[", VK_OEM_4}, {"]", VK_OEM_6},
      {";", VK_OEM_1}, {"'", VK_OEM_7}, {",", VK_OEM_COMMA}, {".", VK_OEM_PERIOD}, {"/", VK_OEM_2},
      {"\\", VK_OEM_5}, {"`", VK_OEM_3},
  };
  for (const auto& [token, key] : keys) {
    if (name == token) return key;
  }
  return 0;
}

Accelerator parseAccelerator(const std::string& accelerator) {
  auto lower = accelerator;
  for (char& c : lower) {
    if (c >= 'A' && c <= 'Z') c = static_cast<char>('a' + (c - 'A'));
  }
  auto remaining = trim(lower);
  if (remaining.empty()) throw std::invalid_argument("Accelerator must not be empty.");
  UINT modifiers = 0;
  std::string_view name;
  for (;;) {
    auto separator = remaining.find('+');
    auto token = trim(remaining.substr(0, separator));
    // A final '+' after a separator can be spelled "Ctrl++", "Ctrl + +" or "Ctrl+Plus".
    if (token.empty() && separator != std::string_view::npos && trim(remaining.substr(separator + 1)).empty()) {
      token = "+";
      separator = std::string_view::npos;
    }
    if (token.empty()) {
      throw std::invalid_argument("Invalid accelerator '" + accelerator + "': expected keys separated by '+', such as 'CmdOrCtrl+S'.");
    }
    if (token == "cmdorctrl" || token == "commandorcontrol" || token == "ctrl" || token == "control") {
      modifiers |= MOD_CONTROL;
    } else if (token == "cmd" || token == "command" || token == "meta" || token == "super" || token == "win" || token == "windows") {
      modifiers |= MOD_WIN;
    } else if (token == "alt" || token == "opt" || token == "option") {
      modifiers |= MOD_ALT;
    } else if (token == "shift") {
      modifiers |= MOD_SHIFT;
    } else if (!name.empty()) {
      throw std::invalid_argument("Accelerator '" + accelerator + "' names more than one key.");
    } else {
      name = token;
    }
    if (separator == std::string_view::npos) break;
    remaining.remove_prefix(separator + 1);
  }
  if (name.empty()) throw std::invalid_argument("Accelerator '" + accelerator + "' needs a key besides its modifiers.");
  if (name == "+" || name == "plus") return {modifiers, 0};
  const UINT key = virtualKey(name);
  if (key == 0) throw std::invalid_argument("Unknown key '" + std::string(name) + "' in accelerator '" + accelerator + "'.");
  return {modifiers, key};
}

struct Shortcut {
  std::string id;
  Accelerator accelerator;
  Callback<void()> onTrigger;
};

// All access is on the UI thread, including runtime teardown. Keep the JS id distinct from the reusable Win32 id.
std::map<int, Shortcut> shortcuts;
uint64_t serial = 0;
constexpr unsigned kIdCount = 0xc000; // RegisterHotKey reserves 0xc000 through 0xffff for shared DLLs.
HWND receiver = nullptr;

auto findShortcut(const std::string& id) {
  return std::find_if(shortcuts.begin(), shortcuts.end(), [&](const auto& entry) { return entry.second.id == id; });
}

bool registered(Accelerator accelerator) {
  return std::any_of(shortcuts.begin(), shortcuts.end(), [&](const auto& entry) { return entry.second.accelerator == accelerator; });
}

LRESULT CALLBACK receive(HWND window, UINT message, WPARAM wParam, LPARAM lParam) noexcept {
  // The receiver has no user-facing lifetime. Only unregisterAll destroys it.
  if (message == WM_CLOSE) return 0;
  if (message != WM_HOTKEY) return DefWindowProcW(window, message, wParam, lParam);
  if (window != receiver || wParam >= kIdCount) return 0;
  const auto entry = shortcuts.find(static_cast<int>(wParam));
  // A WM_HOTKEY already in the queue can outlive its registration.
  const Accelerator pressed{static_cast<UINT>(LOWORD(lParam)) & ~MOD_NOREPEAT, HIWORD(lParam)};
  if (entry == shortcuts.end() || entry->second.accelerator != pressed) return 0;
  try {
    // The handler can unregister itself or every shortcut while it runs.
    const auto callback = entry->second.onTrigger;
    callback.callSync();
  } catch (...) {
    GlobalErrorHandler::reportError(ErrorSource::UICallback, std::current_exception());
  }
  return 0;
}

// A message-only window can receive a shortcut registered at bundle startup, before any app window exists.
void ensureReceiver() {
  if (receiver != nullptr) return;
  static constexpr wchar_t className[] = L"NitroDesktopShortcuts";
  static std::once_flag once;
  std::call_once(once, [] {
    WNDCLASSW description{};
    description.hInstance = GetModuleHandleW(nullptr);
    description.lpszClassName = className;
    description.lpfnWndProc = receive;
    if (!RegisterClassW(&description)) {
      throw std::runtime_error("Cannot register the desktop shortcut window class (Win32 error " + std::to_string(GetLastError()) + ").");
    }
    windows::addRuntimeTeardownHook(HybridDesktopShortcuts::unregisterAll);
  });
  receiver = CreateWindowExW(0, className, L"", 0, 0, 0, 0, 0, HWND_MESSAGE, nullptr, GetModuleHandleW(nullptr), nullptr);
  if (receiver == nullptr) {
    throw std::runtime_error("Cannot create the desktop shortcut window (Win32 error " + std::to_string(GetLastError()) + ").");
  }
}

} // namespace

std::string HybridDesktopShortcuts::registerShortcut(const std::string& accelerator, const Callback<void()>& onTrigger) {
  const auto parsed = parseAccelerator(accelerator);
  if (parsed.key == 0) {
    throw std::invalid_argument("Key '+' in '" + accelerator + "' has no fixed key and cannot be a global shortcut.");
  }
  if (parsed.key == VK_F12) throw std::runtime_error("Windows reserves F12 for the debugger. Choose another shortcut.");
  if (registered(parsed)) throw std::runtime_error("Global shortcut '" + accelerator + "' is already registered.");
  if (shortcuts.size() == kIdCount) throw std::runtime_error("No global shortcut IDs are available.");
  ensureReceiver();
  int number;
  do {
    number = static_cast<int>(++serial % kIdCount);
  } while (shortcuts.contains(number));
  auto id = std::to_string(serial);
  shortcuts.emplace(number, Shortcut{id, parsed, onTrigger});
  if (!RegisterHotKey(receiver, number, parsed.modifiers | MOD_NOREPEAT, parsed.key)) {
    const auto error = GetLastError();
    shortcuts.erase(number);
    throw std::runtime_error("Failed to register global shortcut '" + accelerator + "' (Win32 error " + std::to_string(error) +
                             "). The system or another app may have reserved it.");
  }
  return id;
}

void HybridDesktopShortcuts::unregisterShortcut(const std::string& id) {
  const auto entry = findShortcut(id);
  if (entry == shortcuts.end()) return;
  if (!UnregisterHotKey(receiver, entry->first)) {
    throw std::runtime_error("Failed to unregister global shortcut (Win32 error " + std::to_string(GetLastError()) + ").");
  }
  shortcuts.erase(entry);
}

void HybridDesktopShortcuts::unregisterAll() {
  if (receiver == nullptr) return;
  for (const auto& [number, shortcut] : shortcuts) {
    UnregisterHotKey(receiver, number);
  }
  shortcuts.clear();
  DestroyWindow(std::exchange(receiver, nullptr));
}

bool HybridDesktopShortcuts::isRegistered(const std::string& accelerator) {
  try {
    return registered(parseAccelerator(accelerator));
  } catch (const std::invalid_argument&) {
    return false;
  }
}

bool HybridDesktopShortcuts::dispatchShortcutForTesting(const std::string& id) {
  const auto entry = findShortcut(id);
  if (entry == shortcuts.end()) return false;
  const auto key = entry->second.accelerator;
  SendMessageW(receiver, WM_HOTKEY, entry->first, MAKELPARAM(key.modifiers, key.key));
  return true;
}

} // namespace margelo::nitro::desktop
