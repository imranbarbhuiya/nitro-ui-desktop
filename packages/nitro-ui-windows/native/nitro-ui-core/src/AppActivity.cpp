#include <NitroUIErrors/UncaughtErrorReporter.hpp>
#include <NitroUICore/AppActivity.hpp>
#include <cstdint>
#include <map>
#include <windows.h>

namespace margelo::nitro::core {

namespace {
  // The foreground window's app while Windows reports none, as it does for a moment during a switch.
  bool wasForeground = false;

  bool isForeground() {
    const HWND window = GetForegroundWindow();
    if (window != nullptr) {
      DWORD process = 0;
      GetWindowThreadProcessId(window, &process);
      wasForeground = process == GetCurrentProcessId();
    }
    return wasForeground;
  }

  bool isShown(HWND window) {
    return IsWindowVisible(window) && !IsIconic(window);
  }

  bool hasShownWindow() {
    bool shown = false;
    EnumThreadWindows(
        GetCurrentThreadId(),
        [](HWND window, LPARAM result) -> BOOL {
          // Owned windows (menus, tooltips) and tool windows (a tray icon's) come and go with the app's own.
          const bool own = GetWindow(window, GW_OWNER) == nullptr && (GetWindowLongPtrW(window, GWL_EXSTYLE) & WS_EX_TOOLWINDOW) == 0;
          if (!own || !isShown(window)) return TRUE;
          *reinterpret_cast<bool*>(result) = true;
          return FALSE;
        },
        reinterpret_cast<LPARAM>(&shown));
    return shown;
  }

  struct Observers {
    std::map<uint64_t, std::function<void()>> listeners;
    uint64_t nextId = 0;
    HWINEVENTHOOK hooks[3] = {};

    static Observers& shared() {
      static Observers observers;
      return observers;
    }

    void start() {
      const DWORD process = GetCurrentProcessId();
      hooks[0] = SetWinEventHook(EVENT_SYSTEM_FOREGROUND, EVENT_SYSTEM_FOREGROUND, nullptr, &onEvent, 0, 0, WINEVENT_OUTOFCONTEXT);
      hooks[1] = SetWinEventHook(EVENT_SYSTEM_MINIMIZESTART, EVENT_SYSTEM_MINIMIZEEND, nullptr, &onEvent, process, 0, WINEVENT_OUTOFCONTEXT);
      hooks[2] = SetWinEventHook(EVENT_OBJECT_DESTROY, EVENT_OBJECT_HIDE, nullptr, &onEvent, process, 0, WINEVENT_OUTOFCONTEXT);
    }

    void stop() {
      for (auto& hook : hooks) {
        if (hook != nullptr) UnhookWinEvent(hook);
        hook = nullptr;
      }
    }

    static void CALLBACK onEvent(HWINEVENTHOOK, DWORD, HWND window, LONG object, LONG child, DWORD, DWORD) {
      if (window == nullptr || object != OBJID_WINDOW || child != CHILDID_SELF) return;
      // XAML's own child windows show and hide too. A destroyed window has no ancestor to ask for.
      if (IsWindow(window) && GetAncestor(window, GA_ROOT) != window) return;
      // A listener may remove itself or another one.
      const auto snapshot = shared().listeners;
      for (const auto& [id, listener] : snapshot) {
        if (!shared().listeners.contains(id)) continue;
        try {
          listener();
        } catch (...) {
          nitroui::UncaughtErrorReporter::report(ErrorSource::NativeCallback, std::current_exception());
        }
      }
    }
  };
} // namespace

AppActivity appActivity() {
  if (!hasShownWindow()) return AppActivity::Background;
  return isForeground() ? AppActivity::Active : AppActivity::Inactive;
}

AppActivity windowActivity(void* hwnd) {
  const auto window = static_cast<HWND>(hwnd);
  if (!IsWindow(window) || !isShown(window)) return AppActivity::Background;
  if (!isForeground()) return AppActivity::Inactive;
  // Another window of the app's own can be in front. One this window owns (a dialog) is part of it.
  const HWND front = GetForegroundWindow();
  return front == nullptr || front == window || GetAncestor(front, GA_ROOTOWNER) == window ? AppActivity::Active : AppActivity::Inactive;
}

std::shared_ptr<void> observeAppActivity(std::function<void()> listener) {
  auto& observers = Observers::shared();
  if (observers.listeners.empty()) observers.start();
  const uint64_t id = observers.nextId++;
  observers.listeners.emplace(id, std::move(listener));
  return std::shared_ptr<void>(nullptr, [id](void*) {
    auto& current = Observers::shared();
    current.listeners.erase(id);
    if (current.listeners.empty()) current.stop();
  });
}

} // namespace margelo::nitro::core
