#include "AppEvents.hpp"
#include "DesktopWindows.hpp"
#include "Dialogs.hpp"
#include "Menu.hpp"
#include "Notifications.hpp"
#include <NitroDesktop/AppHostHooks.hpp>
#include <NitroWindows/AppHost.hpp>
#include <commctrl.h>
#include <shobjidl.h>
#include <wtsapi32.h>
#include <array>
#include <cmath>
#include <cstdio>
#include <cstring>
#include <stdexcept>
#include <utility>

namespace margelo::nitro::desktop {
namespace {

using Screens = std::vector<DisplayInfo>;
app::Listeners<const Screens&> screenListeners;
app::Listeners<PowerEventType> powerListeners;
std::optional<Callback<bool()>> quitHandler;
bool askingToQuit = false;
bool quitting = false;

HWND root = nullptr;
HPOWERNOTIFY displayNotification = nullptr;
bool sessionRegistered = false;
bool retryingSession = false;
unsigned sessionRetries = 0;
const UINT_PTR sessionTimerId = reinterpret_cast<UINT_PTR>(&sessionRetries);
std::optional<bool> displayOn;
std::optional<bool> sessionActive;
Screens lastScreens;
bool screenCheckPending = false;
uint64_t generation = 0;

enum class Visibility { Default, Hidden, Visible, Active };
Visibility visibility = Visibility::Default;
UINT taskbarCreated = 0;
std::string badge;
uint64_t nextRequest = 0;
uint64_t flashRequest = 0;
BounceType flashType = BounceType::INFORMATIONAL;

bool shouldQuit() {
  if (quitting || !quitHandler) return true;
  if (askingToQuit) return false;
  auto handler = *quitHandler;
  askingToQuit = true;
  bool allow = true;
  try {
    allow = handler.callSync();
  } catch (...) {
    nitroui::UncaughtErrorReporter::report(ErrorSource::UICallback, std::current_exception());
  }
  askingToQuit = false;
  return allow;
}

void setVisibility(Visibility action) {
  visibility = action;
  if (!root) return;
  switch (action) {
    case Visibility::Default: break;
    case Visibility::Hidden: ShowWindow(root, SW_HIDE); break;
    case Visibility::Visible: ShowWindow(root, SW_SHOWNA); break;
    case Visibility::Active:
      ShowWindow(root, IsIconic(root) ? SW_RESTORE : SW_SHOW);
      SetForegroundWindow(root);
      break;
  }
}

// An overlay is drawn at 16 logical pixels by Explorer. Keep the full text as the accessible description.
HICON badgeIcon(const std::wstring& text) {
  constexpr int size = 48;
  BITMAPINFO info{};
  info.bmiHeader.biSize = sizeof(BITMAPINFOHEADER);
  info.bmiHeader.biWidth = size;
  info.bmiHeader.biHeight = -size;
  info.bmiHeader.biPlanes = 1;
  info.bmiHeader.biBitCount = 32;
  info.bmiHeader.biCompression = BI_RGB;
  void* pixels = nullptr;
  auto bitmap = CreateDIBSection(nullptr, &info, DIB_RGB_COLORS, &pixels, nullptr, 0);
  std::array<unsigned char, size * size / 8> opaque{};
  auto mask = CreateBitmap(size, size, 1, 1, opaque.data());
  auto dc = CreateCompatibleDC(nullptr);
  auto font = CreateFontW(text.size() == 1 ? -36 : -27, 0, 0, 0, FW_BOLD, FALSE, FALSE, FALSE, DEFAULT_CHARSET, OUT_DEFAULT_PRECIS,
                          CLIP_DEFAULT_PRECIS, ANTIALIASED_QUALITY, DEFAULT_PITCH, L"Segoe UI");
  HICON icon = nullptr;
  if (bitmap && mask && dc && font) {
    auto oldBitmap = SelectObject(dc, bitmap);
    auto oldFont = SelectObject(dc, font);
    RECT bounds{0, 0, size, size};
    PatBlt(dc, 0, 0, size, size, BLACKNESS);
    SetTextColor(dc, RGB(255, 255, 255));
    SetBkMode(dc, TRANSPARENT);
    DrawTextW(dc, text.size() <= 2 ? text.c_str() : L"…", -1, &bounds, DT_CENTER | DT_VCENTER | DT_SINGLELINE | DT_NOPREFIX);
    GdiFlush();
    SelectObject(dc, oldFont);
    SelectObject(dc, oldBitmap);
    // The grayscale glyph coverage becomes white lettering on a red disc, with transparent corners.
    auto data = static_cast<uint32_t*>(pixels);
    for (int y = 0; y < size; ++y) {
      for (int x = 0; x < size; ++x) {
        auto& pixel = data[y * size + x];
        const auto dx = 2 * x + 1 - size;
        const auto dy = 2 * y + 1 - size;
        const auto coverage = pixel & 255;
        pixel = dx * dx + dy * dy < size * size ? 0xffff0000 | (coverage << 8) | coverage : 0;
      }
    }
    ICONINFO image{TRUE, 0, 0, mask, bitmap};
    icon = CreateIconIndirect(&image);
  }
  if (font) DeleteObject(font);
  if (dc) DeleteDC(dc);
  if (mask) DeleteObject(mask);
  if (bitmap) DeleteObject(bitmap);
  if (!icon) throw std::runtime_error("DesktopApp: unable to create a taskbar badge.");
  return icon;
}

// Explorer may not have created this window's taskbar button yet. Keep the requested text for TaskbarButtonCreated.
void applyBadge() noexcept {
  if (!root) return;
  try {
    winrt::com_ptr<ITaskbarList3> taskbar;
    winrt::check_hresult(CoCreateInstance(CLSID_TaskbarList, nullptr, CLSCTX_INPROC_SERVER, IID_PPV_ARGS(taskbar.put())));
    winrt::check_hresult(taskbar->HrInit());
    const auto description = std::wstring(winrt::to_hstring(badge));
    auto icon = badge.empty() ? nullptr : badgeIcon(description);
    const auto hr = taskbar->SetOverlayIcon(root, icon, description.c_str());
    if (icon) DestroyIcon(icon);
    winrt::check_hresult(hr);
  } catch (const std::exception& error) {
    std::fprintf(stderr, "DesktopApp: taskbar badge unavailable: %s\n", error.what());
  } catch (...) {
    std::fprintf(stderr, "DesktopApp: taskbar badge unavailable (HRESULT 0x%08lx).\n", static_cast<unsigned long>(winrt::to_hresult()));
  }
}

void flash() {
  if (!root) return;
  const bool critical = flashType == BounceType::CRITICAL;
  FLASHWINFO info{sizeof(FLASHWINFO), root};
  info.dwFlags = flashRequest == 0 ? FLASHW_STOP : FLASHW_TRAY | (critical ? FLASHW_TIMERNOFG : 0);
  info.uCount = critical ? 0 : 1;
  FlashWindowEx(&info); // Returns the previous caption state.
}

void checkScreens() {
  if (screenCheckPending || screenListeners.empty()) return;
  screenCheckPending = windows::enqueueOnUIThread([runtime = generation] {
    if (runtime != generation) return;
    screenCheckPending = false;
    if (screenListeners.empty()) return;
    auto screens = HybridDesktopApp::getScreens();
    if (screens == lastScreens) return;
    lastScreens = screens;
    screenListeners.emit(screens);
  });
}

void stopSessionRetry() noexcept {
  if (std::exchange(retryingSession, false)) KillTimer(root, sessionTimerId);
  sessionRetries = 0;
}

void observeSession() noexcept {
  if (WTSRegisterSessionNotification(root, NOTIFY_FOR_THIS_SESSION)) {
    sessionRegistered = true;
    stopSessionRetry();
    return;
  }
  const auto error = GetLastError();
  // During login the Remote Desktop Services dependencies may still be starting. Retry once a second for ten seconds.
  if (error == RPC_S_INVALID_BINDING && sessionRetries < 10) {
    if (retryingSession) return;
    retryingSession = SetTimer(root, sessionTimerId, 1000, nullptr) != 0;
    if (retryingSession) {
      std::fprintf(stderr, "DesktopApp: session service not ready, retrying notification registration.\n");
      return;
    }
  }
  stopSessionRetry();
  std::fprintf(stderr, "DesktopApp: session notifications unavailable (Windows error %lu).\n", error);
}

void observePower() noexcept {
  if (!root || powerListeners.empty()) return;
  // Display power, session changes, and ordinary suspend/resume broadcasts work independently.
  displayNotification = RegisterPowerSettingNotification(root, &GUID_SESSION_DISPLAY_STATUS, DEVICE_NOTIFY_WINDOW_HANDLE);
  if (!displayNotification) {
    std::fprintf(stderr, "DesktopApp: display notifications unavailable (Windows error %lu).\n", GetLastError());
  }
  observeSession();
}

void stopObservingPower() noexcept {
  stopSessionRetry();
  if (std::exchange(sessionRegistered, false)) WTSUnRegisterSessionNotification(root);
  if (displayNotification) {
    UnregisterPowerSettingNotification(displayNotification);
    displayNotification = nullptr;
  }
  displayOn.reset();
  sessionActive.reset();
}

void detach() noexcept {
  stopObservingPower();
  root = nullptr;
}

void powerBroadcast(WPARAM event, LPARAM data) {
  if (event == PBT_APMSUSPEND) {
    powerListeners.emit(PowerEventType::WILLSLEEP);
  } else if (event == PBT_APMRESUMEAUTOMATIC) {
    powerListeners.emit(PowerEventType::DIDWAKE);
  } else if (event == PBT_POWERSETTINGCHANGE && data) {
    auto setting = reinterpret_cast<const POWERBROADCAST_SETTING*>(data);
    if (setting->PowerSetting != GUID_SESSION_DISPLAY_STATUS || setting->DataLength != sizeof(DWORD)) return;
    DWORD status;
    std::memcpy(&status, setting->Data, sizeof(status));
    // The first notification establishes the current state. Dimming does not put a screen to sleep.
    const bool on = status != 0;
    const auto previous = std::exchange(displayOn, on);
    if (previous && *previous != on) powerListeners.emit(on ? PowerEventType::SCREENSDIDWAKE : PowerEventType::SCREENSDIDSLEEP);
  }
}

void sessionChanged(WPARAM event) {
  const bool active = event == WTS_SESSION_UNLOCK || event == WTS_CONSOLE_CONNECT || event == WTS_REMOTE_CONNECT;
  if (!active && event != WTS_SESSION_LOCK && event != WTS_CONSOLE_DISCONNECT && event != WTS_REMOTE_DISCONNECT) return;
  if (sessionActive == active) return;
  sessionActive = active;
  powerListeners.emit(active ? PowerEventType::SESSIONDIDBECOMEACTIVE : PowerEventType::SESSIONDIDRESIGNACTIVE);
}

LRESULT CALLBACK windowProcedure(HWND hwnd, UINT message, WPARAM wParam, LPARAM lParam, UINT_PTR id, DWORD_PTR) noexcept {
  try {
    if (message == WM_NCDESTROY) {
      dialogs::close(hwnd);
      menu::detach(hwnd);
      RemoveWindowSubclass(hwnd, windowProcedure, id);
      detach();
    } else if (message == WM_TIMER && wParam == sessionTimerId) {
      if (retryingSession && !powerListeners.empty()) {
        ++sessionRetries;
        observeSession();
      }
      return 0;
    } else if (message == WM_CLOSE && !quitting && app::keepHostForDesktopWindows()) {
      // The renderer needs the main window until runtime teardown.
      dialogs::close(hwnd);
      setVisibility(Visibility::Hidden);
      return 0;
    } else if (message == WM_CLOSE || message == WM_QUERYENDSESSION) {
      if (!shouldQuit()) return 0;
      if (message == WM_CLOSE) dialogs::close(hwnd);
    } else if (message == WM_DISPLAYCHANGE || message == WM_DPICHANGED || message == WM_SETTINGCHANGE) {
      checkScreens();
    } else if (message == WM_POWERBROADCAST) {
      powerBroadcast(wParam, lParam);
    } else if (message == WM_WTSSESSION_CHANGE) {
      sessionChanged(wParam);
    } else if (taskbarCreated && message == taskbarCreated && !badge.empty()) {
      applyBadge();
    }
  } catch (...) {
    nitroui::UncaughtErrorReporter::report(ErrorSource::UICallback, std::current_exception());
  }
  return DefSubclassProc(hwnd, message, wParam, lParam);
}

} // namespace

void app::observeLifecycle() {
  taskbarCreated = RegisterWindowMessageW(L"TaskbarButtonCreated");
  if (!taskbarCreated) std::fprintf(stderr, "DesktopApp: taskbar notifications unavailable (Windows error %lu).\n", GetLastError());
  windows::addRuntimeTeardownHook([] {
    app::detachViewAttachments();
    dialogs::teardown();
    notifications::teardown();
    menu::teardown();
    app::closeDesktopWindows();
    if (root) {
      RemoveWindowSubclass(root, windowProcedure, 1);
      detach();
    }
    ++generation;
    screenCheckPending = false;
    screenListeners.clear();
    powerListeners.clear();
    lastScreens.clear();
    quitHandler.reset();
    quitting = false;
    visibility = Visibility::Default;
    badge.clear();
    flashRequest = 0;
  });
}

void app::quitIfLastWindowClosed() {
  if (visibility != Visibility::Hidden || keepHostForDesktopWindows()) return;
  // Let close listeners open a replacement. A quit veto must leave a way back to the app.
  windows::enqueueOnUIThread([runtime = generation] {
    if (runtime != generation || visibility != Visibility::Hidden || keepHostForDesktopWindows() || quitting) return;
    HybridDesktopApp::quit();
    if (!quitting && visibility == Visibility::Hidden) setVisibility(Visibility::Visible);
  });
}

void app::windowShown(HWND hwnd) {
  winrt::check_bool(SetWindowSubclass(hwnd, windowProcedure, 1, 0));
  root = hwnd;
  menu::attach(hwnd, true);
  observePower();
  if (!badge.empty()) applyBadge();
  if (flashRequest) flash();
  setVisibility(visibility);
}

void HybridDesktopApp::setDockBadge(const std::string& label) {
  if (label.find('\0') != std::string::npos) throw std::invalid_argument("DesktopApp: invalid badge text.");
  badge = label;
  applyBadge();
}

std::string HybridDesktopApp::getDockBadge() { return badge; }

double HybridDesktopApp::bounceDock(BounceType type) {
  flashType = type;
  flashRequest = ++nextRequest;
  flash();
  return static_cast<double>(flashRequest);
}

void HybridDesktopApp::cancelBounceDock(double requestId) {
  if (!std::isfinite(requestId) || requestId != std::trunc(requestId)) throw std::invalid_argument("DesktopApp: invalid bounce ID.");
  if (!flashRequest || requestId != static_cast<double>(flashRequest)) return;
  flashRequest = 0;
  flash();
}

void HybridDesktopApp::hide() { setVisibility(Visibility::Hidden); }
void HybridDesktopApp::show() { setVisibility(Visibility::Visible); }
void HybridDesktopApp::activate() { setVisibility(Visibility::Active); }

ActivationPolicy HybridDesktopApp::getActivationPolicy() {
  throw std::runtime_error("DesktopApp.getActivationPolicy is available only on macOS.");
}

bool HybridDesktopApp::setActivationPolicy(ActivationPolicy) {
  throw std::runtime_error("DesktopApp.setActivationPolicy is available only on macOS.");
}

void HybridDesktopApp::quit() {
  if (quitting || !shouldQuit()) return;
  quitting = true;
  windows::AppHost::exit(0);
}

void HybridDesktopApp::setShouldQuitHandler(const std::optional<Callback<bool()>>& handler) { quitHandler = handler; }

DesktopSubscription HybridDesktopApp::addOnScreensChangedListener(const Callback<void(const Screens&)>& listener) {
  if (screenListeners.empty()) lastScreens = getScreens();
  return screenListeners.add(listener);
}

DesktopSubscription HybridDesktopApp::addOnPowerEventListener(const Callback<void(PowerEventType)>& listener) {
  const bool first = powerListeners.empty();
  auto subscription = powerListeners.add(listener);
  if (first) observePower();
  return DesktopSubscription(Callback<void()>::make([remove = std::move(subscription.remove)] {
    remove.callSync();
    if (powerListeners.empty()) stopObservingPower();
  }));
}

} // namespace margelo::nitro::desktop
