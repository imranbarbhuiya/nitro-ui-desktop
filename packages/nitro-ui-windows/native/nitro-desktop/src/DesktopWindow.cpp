#include "DesktopWindows.hpp"
#include "Dialogs.hpp"
#include "Menu.hpp"
#include "NativeElement.hpp"
#include "NativeWindow.hpp"
#include "WindowGeometry.hpp"
#include <NitroDesktop/HybridDesktopWindow.hpp>
#include <NitroUIErrors/UncaughtErrorReporter.hpp>
#include <NitroModules/WindowsUIThread.hpp>
#include <NitroUIRenderer/HybridWindow.hpp>
#include <NitroUIRenderer/WinView.hpp>
#include <commctrl.h>
#include <algorithm>
#include <map>
#include <stdexcept>
#include <utility>

#undef TRANSPARENT

namespace margelo::nitro::desktop {
namespace {

namespace mux = renderer::mux;
namespace windowing = winrt::Microsoft::UI::Windowing;
namespace input = winrt::Microsoft::UI::Input;
using renderer::HybridWindow;

// UI-thread ownership. In particular a GC finalizer can release the wrapper on any thread without touching XAML.
std::map<HWND, std::shared_ptr<DesktopWindowState>> open;
std::vector<winrt::weak_ref<mux::Window>> live;
LastWindowClosePolicy policy = LastWindowClosePolicy::QUIT;
uint64_t nextId = 0;

DesktopSubscription inertSubscription() {
  return DesktopSubscription(Callback<void()>::make([] {}));
}

template <class... Args>
struct Event {
  using Listener = Callback<void(Args...)>;
  using Entries = std::map<uint64_t, Listener>;
  std::shared_ptr<Entries> entries;

  DesktopSubscription add(const Listener& listener) {
    if (!entries) entries = std::make_shared<Entries>();
    const auto id = ++nextId;
    entries->emplace(id, listener);
    return DesktopSubscription(Callback<void()>::make([weak = std::weak_ptr(entries), id] {
      if (const auto listeners = weak.lock()) listeners->erase(id);
    }));
  }

  void emit(Args... args) const {
    if (!entries) return;
    // Snapshot in registration order. A callback can remove itself, destroy the window or open another one.
    const auto snapshot = *entries;
    for (const auto& [id, listener] : snapshot) {
      try {
        listener.callSync(args...);
      } catch (...) {
        nitroui::UncaughtErrorReporter::report(ErrorSource::UICallback, std::current_exception());
      }
    }
  }
};

struct DragRegion {
  std::weak_ptr<renderer::WinView> view;
  std::optional<app::WindowDrag> drag;

  explicit DragRegion(const std::shared_ptr<renderer::WinView>& target) : view(target) {
    target->retainHitTestSurface();
  }
  ~DragRegion() {
    try {
      if (const auto target = view.lock()) target->releaseHitTestSurface();
    } catch (...) {
      nitroui::UncaughtErrorReporter::report(ErrorSource::UICallback, std::current_exception());
    }
  }
};

using DragRegions = std::map<uint64_t, DragRegion>;
DragRegions sharedRegions;

uint64_t attachRegion(DragRegions& regions, const std::shared_ptr<renderer::HybridViewSpec>& view) {
  const auto target = std::dynamic_pointer_cast<renderer::WinView>(view);
  if (!target) throw std::invalid_argument("A drag region requires a Windows view.");
  const auto id = ++nextId;
  regions.try_emplace(id, target).first->second.drag.emplace(target->native().element);
  return id;
}

LRESULT CALLBACK windowProc(HWND hwnd, UINT message, WPARAM wParam, LPARAM lParam, UINT_PTR id, DWORD_PTR data) noexcept;

} // namespace

struct DesktopWindowState : std::enable_shared_from_this<DesktopWindowState> {
  std::shared_ptr<HybridWindow> window;
  HWND hwnd;
  windowing::OverlappedPresenter presenter;
  WindowGeometry geometry;
  TitleBarStyle style = TitleBarStyle::DEFAULT;
  WindowVibrancy vibrancy = WindowVibrancy::NONE;
  bool closable = true;
  bool fullscreen = false;
  bool transitioning = false;
  bool asking = false;
  bool visibleAtCloseRequest = false;
  bool finishing = false;
  bool closed = false;
  bool pendingFrame = false;
  WindowFrame lastFrame{0, 0, 0, 0};
  std::optional<Callback<bool()>> shouldClose;
  Event<> focused, blurred, closing;
  Event<const WindowPosition&> moved;
  Event<const WindowSize&> resized;
  Event<bool> fullscreenChanged;
  DragRegions regions;

  explicit DesktopWindowState(const std::shared_ptr<renderer::HybridViewControllerSpec>& controller)
      : window(std::make_shared<HybridWindow>(controller)), hwnd(window->native().hwnd),
        presenter(window->native().window.AppWindow().Presenter().as<windowing::OverlappedPresenter>()) {}

  void setTitle(const std::string& title) {
    if (title.find('\0') != std::string::npos) throw std::invalid_argument("Invalid window title.");
    window->native().window.Title(winrt::to_hstring(title));
  }

  void setClosable(bool value) {
    closable = value;
    if (const auto menu = GetSystemMenu(hwnd, FALSE)) {
      EnableMenuItem(menu, SC_CLOSE, MF_BYCOMMAND | (value ? MF_ENABLED : MF_GRAYED));
      DrawMenuBar(hwnd);
    }
  }

  void setResizable(bool value) {
    presenter.IsMaximizable(value);
    presenter.IsResizable(value);
  }

  void updateTitleBarInput() {
    renderer::updateWindowMenuInsets(hwnd);
    if (style != TitleBarStyle::HIDDENINSET || fullscreen || transitioning) return;
    // WinUI makes the whole caption a drag surface by default. Leave the system buttons alone, but
    // let the app receive pointer presses on its controls and explicitly registered drag regions.
    const auto appWindow = window->native().window.AppWindow();
    const auto bar = appWindow.TitleBar();
    const auto source = input::InputNonClientPointerSource::GetForWindowId(appWindow.Id());
    const auto width = appWindow.ClientSize().Width - bar.LeftInset() - bar.RightInset();
    if (width > 0 && bar.Height() > 0) {
      const winrt::Windows::Graphics::RectInt32 rect{bar.LeftInset(), 0, width, bar.Height()};
      source.SetRegionRects(input::NonClientRegionKind::Passthrough, {rect});
    } else {
      source.ClearRegionRects(input::NonClientRegionKind::Passthrough);
    }
  }

  void setStyle(TitleBarStyle value) {
    if (style == value) return;
    if (value == TitleBarStyle::TRANSPARENT) {
      throw std::invalid_argument("A transparent title bar with a system title is available only on macOS. Use hiddenInset on Windows.");
    }
    auto& native = window->native();
    if (style == TitleBarStyle::HIDDENINSET) {
      input::InputNonClientPointerSource::GetForWindowId(native.window.AppWindow().Id()).ClearRegionRects(input::NonClientRegionKind::Passthrough);
      native.window.ExtendsContentIntoTitleBar(false);
    }
    presenter.SetBorderAndTitleBar(true, value != TitleBarStyle::HIDDEN);
    if (value == TitleBarStyle::HIDDENINSET) native.window.ExtendsContentIntoTitleBar(true);
    style = value;
    setClosable(closable);
    updateTitleBarInput();
  }

  void setMaterial(WindowVibrancy value) {
    if (vibrancy == value) return;
    auto& native = window->native();
    if (value == WindowVibrancy::WINDOW) {
      native.window.SystemBackdrop(mux::Media::MicaBackdrop());
      native.host.Background(nullptr);
      native.transparentBackground = true;
    } else if (value == WindowVibrancy::NONE) {
      native.window.SystemBackdrop(nullptr);
      native.transparentBackground = false;
      const bool dark = native.host.ActualTheme() == mux::ElementTheme::Dark;
      native.host.Background(renderer::toBrush(dark ? 0x202020ffu : 0xf3f3f3ffu));
    } else {
      throw std::invalid_argument("This vibrancy material is available only on macOS. Use window or none on Windows.");
    }
    vibrancy = value;
  }

  void setFullscreen(bool value, bool initial = false) {
    if (fullscreen == value || transitioning) return;
    const auto appWindow = window->native().window.AppWindow();
    transitioning = true;
    if (value) geometry.setFullscreen(true);
    try {
      if (value) appWindow.SetPresenter(windowing::AppWindowPresenterKind::FullScreen);
      else appWindow.SetPresenter(presenter);
    } catch (...) {
      if (value) geometry.setFullscreen(false);
      transitioning = false;
      throw;
    }
    fullscreen = value;
    transitioning = false;
    if (!fullscreen) {
      geometry.setFullscreen(false);
      geometry.applyRestoredFrame();
      setClosable(closable);
      updateTitleBarInput();
    }
    if (initial) {
      windows::enqueueOnUIThread([weak = weak_from_this()] {
        if (const auto state = weak.lock(); state && !state->closed && state->fullscreen) state->fullscreenChanged.emit(true);
      });
    } else {
      fullscreenChanged.emit(value);
    }
  }

  void show() {
    if (IsIconic(hwnd) && !fullscreen) presenter.Restore(false);
    window->native().window.AppWindow().Show(false);
    geometry.applyRestoredFrame();
    winrt::check_bool(SetWindowPos(hwnd, HWND_TOP, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE));
    updateTitleBarInput();
  }

  void initialize(const DesktopWindowOptions& options) {
    setTitle(options.title.value_or(""));
    setStyle(options.titleBarStyle.value_or(TitleBarStyle::DEFAULT));
    setMaterial(options.vibrancy.value_or(WindowVibrancy::NONE));
    if (options.resizable) setResizable(*options.resizable);
    if (options.minimizable) presenter.IsMinimizable(*options.minimizable);
    if (options.alwaysOnTop) presenter.IsAlwaysOnTop(*options.alwaysOnTop);
    setClosable(options.closable.value_or(true));
    geometry.initialize(hwnd, options);
    window->updateScale();
    if (options.fullscreen.value_or(false)) setFullscreen(true, true);
    if (options.show.value_or(true)) show();
    lastFrame = geometry.frame();
  }

  void frameChanged() {
    if (closed || pendingFrame || IsIconic(hwnd)) return;
    // Don't enter JS during WinUI layout or between the move and resize of a single setFrame().
    pendingFrame = windows::enqueueOnUIThread([weak = weak_from_this()] {
      const auto state = weak.lock();
      if (!state || state->closed) return;
      state->pendingFrame = false;
      if (IsIconic(state->hwnd)) return;
      state->geometry.applyRestoredFrame();
      if (!state->window->native().host.XamlRoot()) state->window->updateScale();
      if (state->closed) return;
      state->updateTitleBarInput();
      const auto frame = state->geometry.frame();
      const auto old = std::exchange(state->lastFrame, frame);
      if (frame.x != old.x || frame.y != old.y) state->moved.emit(WindowPosition(frame.x, frame.y));
      if (!state->closed && (frame.width != old.width || frame.height != old.height)) {
        state->resized.emit(WindowSize(frame.width, frame.height));
      }
    });
  }

  void requestClose() {
    if (finishing || asking) return;
    if (shouldClose) {
      auto handler = *shouldClose;
      // A close handler may hide the window before allowing the close or calling destroy().
      visibleAtCloseRequest = IsWindowVisible(hwnd);
      asking = true;
      bool allow = true;
      try {
        allow = handler.callSync();
      } catch (...) {
        nitroui::UncaughtErrorReporter::report(ErrorSource::UICallback, std::current_exception());
      }
      asking = false;
      if (!allow || closed) {
        visibleAtCloseRequest = false;
        return;
      }
    }
    finish(true);
  }

  void finish(bool notify, bool nativeDestroyed = false) {
    if (std::exchange(finishing, true)) return;
    const bool wasVisible = visibleAtCloseRequest || IsWindowVisible(hwnd);
    geometry.save();
    RemoveWindowSubclass(hwnd, windowProc, 1);
    open.erase(hwnd);
    dialogs::close(hwnd);
    menu::detach(hwnd);
    // Close listeners can still read the title and save the last frame. A nested close or destroy
    // is already guarded, even before the native handle is released.
    closed = nativeDestroyed;
    if (notify) closing.emit();
    closed = true;
    regions.clear();
    shouldClose.reset();
    if (!nativeDestroyed) window->close();
    if (notify && wasVisible) app::quitIfLastWindowClosed();
  }
};

namespace {
bool canDrag(HWND hwnd) {
  const auto found = open.find(hwnd);
  return found == open.end() || (!found->second->fullscreen && !found->second->transitioning);
}

LRESULT CALLBACK windowProc(HWND hwnd, UINT message, WPARAM wParam, LPARAM lParam, UINT_PTR id, DWORD_PTR) noexcept {
  const auto found = open.find(hwnd);
  if (found == open.end()) return DefSubclassProc(hwnd, message, wParam, lParam);
  const auto state = found->second;
  if (message == WM_GETMINMAXINFO) {
    const auto result = DefSubclassProc(hwnd, message, wParam, lParam);
    if (!state->closed && !state->fullscreen && !state->transitioning) state->geometry.constrain(*reinterpret_cast<MINMAXINFO*>(lParam));
    return result;
  }
  try {
    if (message == WM_CLOSE) {
      if (state->closable) state->requestClose();
      return 0;
    }
    if (message == WM_NCDESTROY) {
      state->finish(true, true);
    } else if (message == WM_WINDOWPOSCHANGED) {
      if (!state->fullscreen && !state->transitioning) state->geometry.remember();
      state->frameChanged();
    } else if ((message == WM_SIZE && wParam == SIZE_RESTORED) || message == WM_DPICHANGED) {
      state->frameChanged();
    } else if (message == WM_ACTIVATE) {
      const bool active = LOWORD(wParam) != WA_INACTIVE;
      windows::enqueueOnUIThread([weak = state->weak_from_this(), active] {
        if (const auto current = weak.lock(); current && !current->closed) {
          (active ? current->focused : current->blurred).emit();
        }
      });
    }
  } catch (...) {
    nitroui::UncaughtErrorReporter::report(ErrorSource::UICallback, std::current_exception());
    if (message == WM_CLOSE) return 0;
  }
  return DefSubclassProc(hwnd, message, wParam, lParam);
}
} // namespace

void app::closeDesktopWindows() {
  policy = LastWindowClosePolicy::QUIT;
  sharedRegions.clear();
  while (!open.empty()) {
    const auto state = open.begin()->second;
    state->finish(false);
  }
  live.clear();
}

bool app::keepHostForDesktopWindows() {
  // A hidden palette must not strand a running process without a window to return to. Minimized
  // windows are still visible to Windows and have a taskbar button.
  return policy == LastWindowClosePolicy::KEEPRUNNING ||
         std::any_of(open.begin(), open.end(), [](const auto& entry) { return IsWindowVisible(entry.first); });
}

app::WindowDrag::WindowDrag(const mux::UIElement& element) {
  const auto guarded = [](auto body) {
    return [body](const winrt::Windows::Foundation::IInspectable& sender, const mux::Input::PointerRoutedEventArgs& args) {
      try {
        body(sender.as<mux::UIElement>(), args);
      } catch (...) {
        nitroui::UncaughtErrorReporter::report(ErrorSource::UICallback, std::current_exception());
      }
    };
  };
  _pressed = element.PointerPressed(winrt::auto_revoke, guarded([moving = _moving](const mux::UIElement& element, const mux::Input::PointerRoutedEventArgs& args) {
    if (args.Handled() || args.Pointer().PointerDeviceType() != input::PointerDeviceType::Mouse ||
        !args.GetCurrentPoint(nullptr).Properties().IsLeftButtonPressed()) return;
    // Resolve the containing window at press time, since React can move a view between roots.
    const auto root = element.XamlRoot();
    const auto hwnd = renderer::windowForRoot(root);
    if (!hwnd || !canDrag(hwnd)) return;
    args.Handled(true);
    // Not GetMessagePos: the last message can be from before the pointer got here, and the window would jump as far.
    const auto position = args.GetCurrentPoint(nullptr).Position();
    const double scale = root.RasterizationScale();
    POINT point{std::lround(position.X * scale), std::lround(position.Y * scale)};
    winrt::check_bool(ClientToScreen(hwnd, &point));
    element.CapturePointer(args.Pointer());
    ReleaseCapture();
    *moving = hwnd;
    // Leave the XAML input callback before Windows enters the modal move loop.
    PostMessageW(hwnd, WM_NCLBUTTONDOWN, HTCAPTION, MAKELPARAM(point.x, point.y));
  }));
  // WinUI holds the pointer that was pressed on its content, so Windows' move loop hears nothing of it by itself.
  _moved = element.PointerMoved(winrt::auto_revoke, guarded([moving = _moving](auto&&, auto&&) { forward(*moving, WM_MOUSEMOVE, MK_LBUTTON); }));
  const auto end = guarded([moving = _moving](auto&&, auto&&) { forward(std::exchange(*moving, nullptr), WM_LBUTTONUP, 0); });
  _released = element.PointerReleased(winrt::auto_revoke, end);
  _lost = element.PointerCaptureLost(winrt::auto_revoke, end);
}

void app::WindowDrag::end() {
  forward(std::exchange(*_moving, nullptr), WM_LBUTTONUP, 0);
}

void app::WindowDrag::forward(HWND hwnd, UINT message, WPARAM keys) {
  // Screen coordinates, though these messages carry client ones otherwise: with "Show window contents while dragging" off,
  // the move loop of Windows Server 2025 (seen on build 26100) takes them as the pointer's place on the screen.
  POINT point{};
  if (!hwnd || !GetCursorPos(&point)) return;
  PostMessageW(hwnd, message, keys, MAKELPARAM(point.x, point.y));
}

bool app::isDesktopWindow(HWND hwnd) {
  return open.contains(hwnd);
}

void app::toggleDesktopWindowFullscreen(HWND hwnd) {
  if (const auto found = open.find(hwnd); found != open.end()) {
    // A fullscreen listener can close the window during setFullscreen().
    const auto state = found->second;
    state->setFullscreen(!state->fullscreen);
  }
}

void app::bringDesktopWindowsToFront(HWND main, HWND owner) {
  const auto raise = [](HWND hwnd) {
    if (hwnd && IsWindowVisible(hwnd) && !IsIconic(hwnd)) {
      SetWindowPos(hwnd, HWND_TOP, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE);
    }
  };
  // Keep the window that opened the menu above its siblings, without unhiding utility windows.
  if (owner != main) raise(main);
  const auto snapshot = open;
  for (const auto& [hwnd, state] : snapshot) {
    if (hwnd != owner && !state->closed) raise(hwnd);
  }
  if (owner == main || open.contains(owner)) raise(owner);
}

HybridDesktopWindow::HybridDesktopWindow(const std::shared_ptr<renderer::HybridViewControllerSpec>& controller, const DesktopWindowOptions& options)
    : _id(std::to_string(++nextId)) {
  const auto state = std::make_shared<DesktopWindowState>(controller);
  state->initialize(options);
  menu::attach(state->hwnd);
  winrt::check_bool(SetWindowSubclass(state->hwnd, windowProc, 1, 0));
  open.emplace(state->hwnd, state);
  _state = state;
  std::erase_if(live, [](const auto& weak) { return !weak.get(); });
  live.push_back(winrt::make_weak(state->window->native().window));
}

std::shared_ptr<DesktopWindowState> HybridDesktopWindow::active() const {
  const auto state = _state.lock();
  return state && !state->closed ? state : nullptr;
}

uintptr_t HybridDesktopWindow::nativeHandle() const {
  const auto state = active();
  return state && !state->finishing ? reinterpret_cast<uintptr_t>(state->hwnd) : 0;
}

std::string HybridDesktopWindow::getId() { return _id; }

std::string HybridDesktopWindow::getTitle() {
  if (auto state = active()) return winrt::to_string(state->window->native().window.Title());
  return {};
}
void HybridDesktopWindow::setTitle(const std::string& title) {
  if (auto state = active()) state->setTitle(title);
}
bool HybridDesktopWindow::getIsVisible() {
  const auto state = active();
  return state && IsWindowVisible(state->hwnd);
}
bool HybridDesktopWindow::getIsFocused() {
  const auto state = active();
  return state && GetActiveWindow() == state->hwnd;
}
bool HybridDesktopWindow::getIsFullscreen() {
  const auto state = active();
  return state && state->fullscreen;
}
bool HybridDesktopWindow::getIsMinimized() {
  const auto state = active();
  return state && IsIconic(state->hwnd);
}
bool HybridDesktopWindow::getAlwaysOnTop() {
  const auto state = active();
  return state && state->presenter.IsAlwaysOnTop();
}
void HybridDesktopWindow::setAlwaysOnTop(bool value) {
  if (auto state = active()) state->presenter.IsAlwaysOnTop(value);
}
bool HybridDesktopWindow::getResizable() {
  const auto state = active();
  return state && state->presenter.IsResizable();
}
void HybridDesktopWindow::setResizable(bool value) {
  if (auto state = active()) state->setResizable(value);
}
bool HybridDesktopWindow::getClosable() {
  const auto state = active();
  return state && state->closable;
}
void HybridDesktopWindow::setClosable(bool value) {
  if (auto state = active()) state->setClosable(value);
}
bool HybridDesktopWindow::getMinimizable() {
  const auto state = active();
  return state && state->presenter.IsMinimizable();
}
void HybridDesktopWindow::setMinimizable(bool value) {
  if (auto state = active()) state->presenter.IsMinimizable(value);
}
WindowVibrancy HybridDesktopWindow::getVibrancy() {
  const auto state = active();
  return state ? state->vibrancy : WindowVibrancy::NONE;
}
void HybridDesktopWindow::setVibrancy(WindowVibrancy value) {
  if (auto state = active()) state->setMaterial(value);
}
TitleBarStyle HybridDesktopWindow::getTitleBarStyle() {
  const auto state = active();
  return state ? state->style : TitleBarStyle::DEFAULT;
}
void HybridDesktopWindow::setTitleBarStyle(TitleBarStyle value) {
  if (auto state = active()) state->setStyle(value);
}

WindowFrame HybridDesktopWindow::getFrame() {
  if (auto state = active()) return state->geometry.frame();
  return WindowFrame(0, 0, 0, 0);
}
void HybridDesktopWindow::setFrame(const WindowFrame& frame) {
  if (auto state = active()) state->geometry.setFrame(frame);
}
void HybridDesktopWindow::setSize(double width, double height) {
  if (auto state = active()) state->geometry.setSize(width, height);
}
void HybridDesktopWindow::setPosition(double x, double y) {
  if (auto state = active()) state->geometry.setPosition(x, y);
}
void HybridDesktopWindow::setMinSize(double width, double height) {
  if (auto state = active()) state->geometry.setMinSize(width, height);
}
void HybridDesktopWindow::setMaxSize(double width, double height) {
  if (auto state = active()) state->geometry.setMaxSize(width, height);
}

void HybridDesktopWindow::show() {
  if (auto state = active()) state->show();
}
void HybridDesktopWindow::hide() {
  if (auto state = active()) state->window->native().window.AppWindow().Hide();
}
void HybridDesktopWindow::focus() {
  if (auto state = active()) {
    if (IsIconic(state->hwnd)) ShowWindow(state->hwnd, SW_RESTORE);
    state->window->native().window.Activate();
    SetForegroundWindow(state->hwnd);
  }
}
void HybridDesktopWindow::minimize() {
  if (auto state = active(); state && state->presenter.IsMinimizable()) {
    if (state->fullscreen) ShowWindow(state->hwnd, SW_MINIMIZE);
    else state->presenter.Minimize(false);
  }
}
void HybridDesktopWindow::setFullscreen(bool value) {
  if (auto state = active()) state->setFullscreen(value);
}
void HybridDesktopWindow::close() {
  if (auto state = active()) state->requestClose();
}
void HybridDesktopWindow::destroy() {
  if (auto state = active()) state->finish(true);
}

DesktopSubscription HybridDesktopWindow::addDragRegion(const std::shared_ptr<renderer::HybridViewSpec>& view) {
  const auto state = active();
  if (!state) return inertSubscription();
  const auto id = attachRegion(state->regions, view);
  return DesktopSubscription(Callback<void()>::make([weak = _state, id] {
    if (const auto current = weak.lock()) current->regions.erase(id);
  }));
}
void HybridDesktopWindow::setShouldCloseHandler(const std::optional<Callback<bool()>>& handler) {
  if (auto state = active()) state->shouldClose = handler;
}
DesktopSubscription HybridDesktopWindow::addOnFocusListener(const Callback<void()>& listener) {
  if (auto state = active()) return state->focused.add(listener);
  return inertSubscription();
}
DesktopSubscription HybridDesktopWindow::addOnBlurListener(const Callback<void()>& listener) {
  if (auto state = active()) return state->blurred.add(listener);
  return inertSubscription();
}
DesktopSubscription HybridDesktopWindow::addOnMoveListener(const Callback<void(const WindowPosition&)>& listener) {
  if (auto state = active()) return state->moved.add(listener);
  return inertSubscription();
}
DesktopSubscription HybridDesktopWindow::addOnResizeListener(const Callback<void(const WindowSize&)>& listener) {
  if (auto state = active()) return state->resized.add(listener);
  return inertSubscription();
}
DesktopSubscription HybridDesktopWindow::addOnCloseListener(const Callback<void()>& listener) {
  if (auto state = active()) return state->closing.add(listener);
  return inertSubscription();
}
DesktopSubscription HybridDesktopWindow::addOnFullscreenChangeListener(const Callback<void(bool)>& listener) {
  if (auto state = active()) return state->fullscreenChanged.add(listener);
  return inertSubscription();
}

void HybridDesktopWindow::setLastWindowClosePolicy(LastWindowClosePolicy value) { policy = value; }
LastWindowClosePolicy HybridDesktopWindow::getLastWindowClosePolicy() { return policy; }
double HybridDesktopWindow::getOpenWindowCount() { return static_cast<double>(open.size()); }
double HybridDesktopWindow::getLiveNativeWindowCount() {
  std::erase_if(live, [](const auto& weak) { return !weak.get(); });
  return static_cast<double>(live.size());
}
DesktopSubscription HybridDesktopWindow::addWindowDragRegion(const std::shared_ptr<renderer::HybridViewSpec>& view) {
  const auto id = attachRegion(sharedRegions, view);
  return DesktopSubscription(Callback<void()>::make([id] { sharedRegions.erase(id); }));
}

} // namespace margelo::nitro::desktop
