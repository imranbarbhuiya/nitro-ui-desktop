#include "EscapeScope.hpp"
#include "Gestures.hpp"
#include "NativeElement.hpp"
#include "NativeWindow.hpp"
#include "OverlayLayers.hpp"
#include "SheetHost.hpp"
#include <NitroUIErrors/UncaughtErrorReporter.hpp>
#include <NitroModules/WindowsUIThread.hpp>
#include <NitroUIRenderer/HybridScreenStub.hpp>
#include <NitroUIRenderer/HybridWindow.hpp>
#include <algorithm>
#include <cmath>
#include <dwmapi.h>
#include <stdexcept>
#include <utility>
#include <vector>

namespace margelo::nitro::renderer {

namespace media = mux::Media;

// ------------------------------------------------------------------------------------------- Screen
namespace {

/** The display a window is on. Sizes are in points at the window's scale. */
class WinScreen final : public HybridScreenStub {
public:
  WinScreen(HWND window, double scale) : _window(window), _scale(scale) {}
  Size getSize() override {
    MONITORINFO info{sizeof(MONITORINFO)};
    GetMonitorInfoW(MonitorFromWindow(_window, MONITOR_DEFAULTTONEAREST), &info);
    return Size((info.rcMonitor.right - info.rcMonitor.left) / _scale, (info.rcMonitor.bottom - info.rcMonitor.top) / _scale);
  }
  double getDisplayScale() override {
    return _scale;
  }
  double getBrightness() override {
    return 1.0;
  }

private:
  HWND _window;
  double _scale;
};

std::wstring defaultTitle = L"NitroUI";
double defaultWidth = 800;
double defaultHeight = 600;
std::function<void()> onHostWindowClosed;
std::optional<bool> currentThemeOverride;
std::optional<HybridWindow::Placement> nextPlacement;
// UI thread only. A theme change can run a JS listener that opens or closes another window mid-iteration.
std::vector<std::weak_ptr<NativeWindow>>& openWindows() {
  static std::vector<std::weak_ptr<NativeWindow>> windows;
  return windows;
}

void removeWindow(const std::shared_ptr<NativeWindow>& native) {
  std::erase_if(openWindows(), [&](const auto& weak) { return weak.expired() || weak.lock() == native; });
}

std::shared_ptr<NativeWindow> findWindow(HWND hwnd) {
  for (const auto& weak : openWindows()) {
    if (auto native = weak.lock(); native && !native->closed && native->hwnd == hwnd) {
      return native;
    }
  }
  return nullptr;
}

/** The parts of the window XAML doesn't theme: the background behind the content and the title bar. */
void paintTheme(NativeWindow& native, bool dark) {
  if (!native.transparentBackground) {
    native.host.Background(toBrush(dark ? static_cast<double>(0x202020ffu) : static_cast<double>(0xf3f3f3ffu)));
  }
  BOOL darkTitleBar = dark ? TRUE : FALSE;
  DwmSetWindowAttribute(native.hwnd, DWMWA_USE_IMMERSIVE_DARK_MODE, &darkTitleBar, sizeof(darkTitleBar));
}

void applyTheme(NativeWindow& native) {
  const bool dark = currentThemeOverride.value_or(systemPrefersDark());
  native.host.RequestedTheme(dark ? mux::ElementTheme::Dark : mux::ElementTheme::Light);
  // A window that opens in the system's theme raises no ActualThemeChanged.
  paintTheme(native, dark);
}

bool onUIThread() {
  return GetCurrentThreadId() == nitro::windows::uiThreadId();
}

/**
 The name a key listener registers for, as on macOS: the lowercase character the key types without modifiers (in the
 current keyboard layout), iOS's `UIKeyInput*` names (lowercase) for arrows, paging, Escape and F1 to F12, and "\b",
 "\r", "\t" and " " for Backspace, Enter, Tab and Space. Empty for keys with no name (modifiers alone, for example).
 */
std::string keyName(winrt::Windows::System::VirtualKey key) {
  using winrt::Windows::System::VirtualKey;
  const auto code = static_cast<int32_t>(key);
  switch (key) {
    case VirtualKey::Up:
      return "uikeyinputuparrow";
    case VirtualKey::Down:
      return "uikeyinputdownarrow";
    case VirtualKey::Left:
      return "uikeyinputleftarrow";
    case VirtualKey::Right:
      return "uikeyinputrightarrow";
    case VirtualKey::PageUp:
      return "uikeyinputpageup";
    case VirtualKey::PageDown:
      return "uikeyinputpagedown";
    case VirtualKey::Home:
      return "uikeyinputhome";
    case VirtualKey::End:
      return "uikeyinputend";
    case VirtualKey::Escape:
      return "uikeyinputescape";
    case VirtualKey::Back:
      return "\b";
    case VirtualKey::Enter:
      return "\r";
    case VirtualKey::Tab:
      return "\t";
    case VirtualKey::Space:
      return " ";
    default:
      break;
  }
  if (code >= VK_F1 && code <= VK_F12) {
    return "uikeyinputf" + std::to_string(code - VK_F1 + 1);
  }
  if (code >= VK_NUMPAD0 && code <= VK_NUMPAD9) {
    return std::string(1, static_cast<char>('0' + code - VK_NUMPAD0));
  }
  // The unshifted character in the current layout; dead keys report theirs with the top bit set.
  const UINT character = MapVirtualKeyW(static_cast<UINT>(code), MAPVK_VK_TO_CHAR) & 0x7fffffff;
  if (character < 0x20 || character == 0x7f) {
    return {};
  }
  wchar_t lower = static_cast<wchar_t>(character);
  CharLowerBuffW(&lower, 1);
  char utf8[8] = {};
  const int length = WideCharToMultiByte(CP_UTF8, 0, &lower, 1, utf8, sizeof(utf8), nullptr, nullptr);
  return std::string(utf8, length > 0 ? length : 0);
}

std::optional<bool> testLayoutHasAltGr;

uint8_t keyModifiers() {
  const auto down = [](int key) { return (GetKeyState(key) & 0x8000) != 0; };
  // AltGr (right Alt on layouts that have it) arrives as left Ctrl and right Alt: it types characters (`@` on a German
  // layout), it is not a Ctrl+Alt shortcut. On a layout without AltGr (US English), left Ctrl with right Alt is Ctrl+Alt.
  const bool altGr = down(VK_RMENU) && down(VK_LCONTROL) && !down(VK_RCONTROL) && !down(VK_LMENU) && HybridWindow::layoutHasAltGr();
  return static_cast<uint8_t>((down(VK_CONTROL) && !altGr ? HybridViewController::kControl : 0) |
                              (down(VK_MENU) && !altGr ? HybridViewController::kAlt : 0) | (down(VK_SHIFT) ? HybridViewController::kShift : 0));
}

} // namespace

HWND windowForRoot(const mux::XamlRoot& root) {
  if (root != nullptr) {
    for (const auto& weak : openWindows()) {
      if (auto native = weak.lock(); native && native->host.XamlRoot() == root) {
        return native->hwnd;
      }
    }
  }
  return nullptr;
}

mux::Controls::Grid windowHost(HWND hwnd) {
  const auto native = findWindow(hwnd);
  return native ? native->host : nullptr;
}

mux::Controls::ContentControl windowMenuSlot(const mux::Controls::Grid& host) {
  for (const auto& weak : openWindows()) {
    if (auto native = weak.lock(); native && native->host == host) {
      return native->menuSlot;
    }
  }
  return nullptr;
}

mux::Controls::ContentControl windowToolbarSlot(const mux::Controls::Grid& host) {
  for (const auto& weak : openWindows()) {
    if (auto native = weak.lock(); native && native->host == host) {
      return native->toolbarSlot;
    }
  }
  return nullptr;
}

bool isMenuNavigationKey(const mux::DependencyObject& source, const mux::Controls::Grid& host, winrt::Windows::System::VirtualKey key) {
  using winrt::Windows::System::VirtualKey;
  switch (key) {
    case VirtualKey::Left:
    case VirtualKey::Right:
    case VirtualKey::Up:
    case VirtualKey::Down:
    case VirtualKey::Home:
    case VirtualKey::End:
    case VirtualKey::PageUp:
    case VirtualKey::PageDown:
    case VirtualKey::Enter:
    case VirtualKey::Space:
    case VirtualKey::Escape:
    case VirtualKey::Tab:
      break;
    default:
      return false;
  }
  // Shift+Tab still navigates. Ctrl, Alt and the Windows keys can turn a navigation key into a shortcut.
  if (GetKeyState(VK_CONTROL) < 0 || GetKeyState(VK_MENU) < 0 || GetKeyState(VK_LWIN) < 0 || GetKeyState(VK_RWIN) < 0) return false;
  const auto slot = windowMenuSlot(host);
  if (!slot) return false;
  for (auto node = source; node != nullptr && node != host; node = media::VisualTreeHelper::GetParent(node)) {
    if (node == slot) return true;
  }
  return false;
}

void updateWindowMenuInsets(HWND hwnd) {
  const auto native = findWindow(hwnd);
  if (!native || (!native->menuSlot && !native->toolbarSlot)) return;
  mux::Thickness margin{};
  if (native->window.ExtendsContentIntoTitleBar()) {
    const auto app = native->window.AppWindow();
    const auto dpi = GetDpiForWindow(hwnd);
    if (dpi && app.Presenter().Kind() != winrt::Microsoft::UI::Windowing::AppWindowPresenterKind::FullScreen) {
      const auto title = app.TitleBar();
      margin.Left = title.LeftInset() * 96.0 / dpi;
      margin.Right = title.RightInset() * 96.0 / dpi;
    }
  }
  if (native->menuSlot) native->menuSlot.Margin(margin);
  if (!native->toolbarSlot) return;
  // Only what is at the top of the window shares its row with the caption buttons.
  const double menuHeight = native->menuSlot ? native->menuSlot.ActualHeight() : 0;
  if (menuHeight > 0) margin = {};
  margin.Top = menuHeight;
  native->toolbarSlot.Margin(margin);
}

namespace {

/** An empty bar at the top of the window's content, over the root view, which `hostSizeChanged` puts below it. */
mux::Controls::ContentControl addSlot(NativeWindow& native, mux::FrameworkElement::SizeChanged_revoker& sizeChanged) {
  // Keep the root mounted and the full host available to sheets, including one already open.
  mux::Controls::ContentControl slot;
  slot.IsTabStop(false);
  slot.HorizontalContentAlignment(mux::HorizontalAlignment::Stretch);
  slot.VerticalAlignment(mux::VerticalAlignment::Top);
  slot.IsEnabled(SheetHost::topLayer(native.host) == 0);
  sizeChanged = slot.SizeChanged(winrt::auto_revoke, native.resizeContent);
  native.host.Children().InsertAt(1, slot);
  return slot;
}

} // namespace

void setWindowMenu(HWND hwnd, const mux::FrameworkElement& bar) {
  const auto native = findWindow(hwnd);
  if (!native) return;
  if (!native->menuSlot) {
    if (!bar) return;
    native->menuSlot = addSlot(*native, native->menuSizeChanged);
  }
  if (bar) updateWindowMenuInsets(hwnd);
  native->menuSlot.Content(bar);
}

void setWindowToolbar(HWND hwnd, const mux::FrameworkElement& bar) {
  const auto native = findWindow(hwnd);
  if (!native) return;
  if (!native->toolbarSlot) {
    if (!bar) return;
    native->toolbarSlot = addSlot(*native, native->toolbarSizeChanged);
  }
  if (bar) updateWindowMenuInsets(hwnd);
  native->toolbarSlot.Content(bar);
}

mux::FrameworkElement windowToolbar(HWND hwnd) {
  const auto native = findWindow(hwnd);
  return native && native->toolbarSlot ? native->toolbarSlot.Content().try_as<mux::FrameworkElement>() : nullptr;
}

double windowTestScale(const mux::Controls::Grid& host) {
  for (const auto& weak : openWindows()) {
    if (auto native = weak.lock(); native && native->host == host) {
      return native->testScale;
    }
  }
  return 1.0;
}

bool systemPrefersDark() {
  try {
    // The foreground color is white in dark mode and black in light mode.
    const auto foreground = winrt::Windows::UI::ViewManagement::UISettings().GetColorValue(winrt::Windows::UI::ViewManagement::UIColorType::Foreground);
    return (foreground.R + foreground.G + foreground.B) > 3 * 128;
  } catch (const winrt::hresult_error&) {
    return false;
  }
}

// ------------------------------------------------------------------------------------------- Window
void HybridWindow::setDefaults(std::wstring title, double width, double height) {
  defaultTitle = std::move(title);
  defaultWidth = width;
  defaultHeight = height;
}

void HybridWindow::setOnClosed(std::function<void()> onClosed) {
  onHostWindowClosed = std::move(onClosed);
}

void HybridWindow::setTestLayoutHasAltGr(std::optional<bool> hasAltGr) {
  testLayoutHasAltGr = hasAltGr;
}

bool HybridWindow::layoutHasAltGr() {
  if (testLayoutHasAltGr.has_value()) {
    return *testLayoutHasAltGr;
  }
  // Cached per layout: whether any character the layout types needs Ctrl+Alt (VkKeyScanEx's high byte 2 | 4).
  static HKL checkedLayout = nullptr;
  static bool hasAltGr = false;
  const HKL layout = GetKeyboardLayout(0);
  if (layout != checkedLayout) {
    checkedLayout = layout;
    hasAltGr = false;
    for (wchar_t character = 0x21; character < 0x3000 && !hasAltGr; ++character) {
      const SHORT key = VkKeyScanExW(character, layout);
      hasAltGr = key != -1 && ((key >> 8) & 6) == 6;
    }
  }
  return hasAltGr;
}

std::optional<bool> HybridWindow::themeOverride() {
  return currentThemeOverride;
}

namespace {
std::vector<winrt::weak_ref<mux::UIElement>>& overlayLayers() {
  static std::vector<winrt::weak_ref<mux::UIElement>> layers;
  return layers;
}
/** Runs each listener once, also when one of them closes the window again. */
void runClosedListeners(std::map<int, Callback<void()>>& listeners) {
  while (!listeners.empty()) {
    const auto listener = listeners.extract(listeners.begin());
    try {
      listener.mapped().callSync();
    } catch (...) {
      nitroui::UncaughtErrorReporter::report(ErrorSource::UICallback, std::current_exception());
    }
  }
}

} // namespace

void setOverlayLayer(const mux::UIElement& layer, bool overlay) {
  auto& layers = overlayLayers();
  std::erase_if(layers, [&](const auto& weak) {
    const auto element = weak.get();
    return element == nullptr || element == layer;
  });
  if (overlay && layer != nullptr) {
    layers.push_back(winrt::make_weak(layer));
  }
}

bool inOverlayLayer(const mux::DependencyObject& element) {
  const auto& layers = overlayLayers();
  if (layers.empty()) {
    return false;
  }
  for (mux::DependencyObject node = element; node != nullptr; node = mux::Media::VisualTreeHelper::GetParent(node)) {
    for (const auto& weak : layers) {
      if (const auto layer = weak.get(); layer != nullptr && layer == node) {
        return true;
      }
    }
  }
  return false;
}

void HybridWindow::setThemeOverride(std::optional<bool> dark) {
  currentThemeOverride = dark;
  if (openWindows().empty()) {
    WinContext::setDark(dark.value_or(systemPrefersDark()));
    return;
  }
  const auto windows = openWindows();
  for (const auto& weak : windows) {
    if (auto native = weak.lock(); native && !native->closed) {
      applyTheme(*native);
    }
  }
}

/** Gives the window the executable's icon, which `icon` in windows/config.json sets. WinUI shows a generic one otherwise. */
static void useAppIcon(HWND hwnd) {
  const auto load = [hwnd](int width, int height) {
    const UINT dpi = GetDpiForWindow(hwnd);
    // Shared: Windows loads each size once and frees it with the process.
    return LoadImageW(GetModuleHandleW(nullptr), MAKEINTRESOURCEW(1), IMAGE_ICON, GetSystemMetricsForDpi(width, dpi), GetSystemMetricsForDpi(height, dpi),
                      LR_SHARED);
  };
  if (const auto titleBar = load(SM_CXSMICON, SM_CYSMICON)) SendMessageW(hwnd, WM_SETICON, ICON_SMALL, reinterpret_cast<LPARAM>(titleBar));
  if (const auto taskbar = load(SM_CXICON, SM_CYICON)) SendMessageW(hwnd, WM_SETICON, ICON_BIG, reinterpret_cast<LPARAM>(taskbar));
}

HybridWindow::HybridWindow(const std::shared_ptr<HybridViewControllerSpec>& rootViewController) : HybridWindow(nullptr, rootViewController) {}

HybridWindow::HybridWindow(const std::shared_ptr<HybridWindowSceneSpec>& scene, const std::shared_ptr<HybridViewControllerSpec>& rootViewController)
    : _native(std::make_shared<NativeWindow>()), _scene(scene) {
  _native->auxiliary = scene == nullptr;
  _controller = std::dynamic_pointer_cast<HybridViewController>(rootViewController);
  if (_controller == nullptr) {
    throw std::invalid_argument("A Window needs a ViewController created on Windows.");
  }
  mux::Window window;
  window.Title(defaultTitle);
  mux::Controls::Grid host;
  auto root = _controller->rootView()->native().element;
  root.HorizontalAlignment(mux::HorizontalAlignment::Left);
  root.VerticalAlignment(mux::VerticalAlignment::Top);
  root.RenderTransformOrigin({0, 0});
  host.Children().Append(root);
  // Every release in the window reaches the host last: presses some of whose views missed it end there.
  GestureTracker::watchWindow(host);
  window.Content(host);
  _native->window = window;
  _native->host = host;
  _native->hwnd = windowHandle(window);
  useAppIcon(_native->hwnd);
  // An event can close the window and release its last owner while XAML is still delivering callbacks.
  _native->owner.set(this);
  std::weak_ptr<NativeWindow> weak = _native;
  _native->resizeContent = [weak](auto&&, auto&&) {
    if (auto native = weak.lock(); native && !native->closed) {
      if (auto self = native->owner.lock()) {
        self->hostSizeChanged();
      }
    }
  };
  _native->sizeChanged = host.SizeChanged(winrt::auto_revoke, _native->resizeContent);
  _native->loaded = host.Loaded(winrt::auto_revoke, [weak](auto&&, auto&&) {
    auto native = weak.lock();
    if (!native || native->closed || native->host.XamlRoot() == nullptr) {
      return;
    }
    native->xamlRootChanged = native->host.XamlRoot().Changed(winrt::auto_revoke, [weak](auto&&, auto&&) {
      if (auto current = weak.lock(); current && !current->closed) {
        if (auto self = current->owner.lock()) {
          self->updateScale();
        }
      }
    });
    if (auto self = native->owner.lock()) {
      self->updateScale();
    }
  });
  _native->actualThemeChanged = host.ActualThemeChanged(winrt::auto_revoke, [weak](auto&&, auto&&) {
    auto native = weak.lock();
    if (!native || native->closed) {
      return;
    }
    const bool dark = native->host.ActualTheme() == mux::ElementTheme::Dark;
    paintTheme(*native, dark);
    WinContext::setDark(dark);
  });
  // Key listeners see a key before the focused control does (a tunneling event), and a match takes it. While a text
  // input has focus, only shortcuts with Ctrl or Alt reach them, so typing stays typing.
  _native->previewKeyDown = host.PreviewKeyDown(winrt::auto_revoke, [weak](auto&&, const mux::Input::KeyRoutedEventArgs& args) {
    auto native = weak.lock();
    if (!native || native->closed) {
      return;
    }
    auto self = native->owner.lock();
    if (self == nullptr || args.Handled()) {
      return;
    }
    try {
      // The focus is in a layer over the app (the dev tools): its keys are not the app's.
      const auto source = args.OriginalSource().try_as<mux::DependencyObject>();
      if (source != nullptr && inOverlayLayer(source)) {
        return;
      }
      if (native->menuSlot && isMenuNavigationKey(source, native->host, args.Key())) return;
      const auto name = keyName(args.Key());
      const uint8_t modifiers = keyModifiers();
      if (name.empty()) {
        return;
      }
      const auto focused = mux::Input::FocusManager::GetFocusedElement(native->host.XamlRoot());
      const bool typing = focused != nullptr && (focused.try_as<mux::Controls::TextBox>() != nullptr ||
                                                 focused.try_as<mux::Controls::PasswordBox>() != nullptr ||
                                                 focused.try_as<mux::Controls::RichEditBox>() != nullptr);
      // A held Escape closes one sheet, not one per key repeat.
      const bool escape = args.Key() == winrt::Windows::System::VirtualKey::Escape && modifiers == 0 && !args.KeyStatus().WasKeyDown;
      // A part of the window that takes Escape while focus is in it (a sidebar over the detail) takes it first, as a sheet
      // would: also while a text field in it is being edited.
      if (escape && focused != nullptr && EscapeScope::handle(focused.try_as<mux::DependencyObject>())) {
        args.Handled(true);
        return;
      }
      if (typing && (modifiers & (HybridViewController::kControl | HybridViewController::kAlt)) == 0) {
        // Escape still closes a sheet while its text field is being edited, as it closes a dialog.
        if (escape && SheetHost::requestDismissTopmost(native->host)) {
          args.Handled(true);
        }
        return;
      }
      if (HybridViewController::dispatchKey(*self, name, modifiers)) {
        args.Handled(true);
      } else if (escape && SheetHost::requestDismissTopmost(native->host)) {
        args.Handled(true);
      }
    } catch (...) {
      nitroui::UncaughtErrorReporter::report(ErrorSource::UICallback, std::current_exception());
    }
  });
  // The system app mode changed: follow it unless Appearance.setColorScheme overrides it. Fires on a background thread.
  _native->settings = winrt::Windows::UI::ViewManagement::UISettings();
  _native->colorValuesChanged = _native->settings.ColorValuesChanged([weak](auto&&, auto&&) {
    nitro::windows::enqueueOnUIThread([weak] {
      if (auto native = weak.lock(); native && !native->closed) {
        applyTheme(*native);
      }
    });
  });
  _native->closedRevoker = window.Closed(winrt::auto_revoke, [weak](auto&&, auto&&) {
    auto native = weak.lock();
    if (!native || native->closed) {
      return;
    }
    native->closed = true;
    // XAML removes the content before the window goes, which would show an empty black window for a few frames.
    ShowWindow(native->hwnd, SW_HIDE);
    removeWindow(native);
    // After this handler: the listeners unmount the views of the window XAML is closing. The teardown the host queues
    // below runs after them. They don't keep the window, whose native side goes with it.
    if (auto self = native->owner.lock(); self != nullptr && !self->_closedListeners->empty()) {
      nitro::windows::enqueueOnUIThread([listeners = self->_closedListeners] { runClosedListeners(*listeners); });
    }
    if (!native->auxiliary && onHostWindowClosed) {
      auto callback = std::exchange(onHostWindowClosed, nullptr);
      callback();
    }
  });
  applyTheme(*_native);
  if (!_native->auxiliary) {
    resizeClient(defaultWidth, defaultHeight);
  }
  openWindows().push_back(_native);
}

void HybridWindow::hostSizeChanged() {
  const double scale = _native->testScale;
  const double width = _native->host.ActualWidth() / scale;
  // The bars occupy XAML points. Only the app content below them takes the extra test scale.
  const auto barHeight = [](const mux::Controls::ContentControl& slot) { return slot ? slot.ActualHeight() : 0; };
  const double top = barHeight(_native->menuSlot) + barHeight(_native->toolbarSlot);
  if (_native->toolbarSlot) updateWindowMenuInsets(_native->hwnd);
  const double height = std::max(0.0, _native->host.ActualHeight() - top) / scale;
  auto root = _controller->rootView()->native().element;
  if (_native->menuSlot || _native->toolbarSlot) root.Margin({0, top, 0, 0});
  root.Width(width);
  root.Height(height);
  _controller->setSize(width, height);
}

HybridWindow::~HybridWindow() {
  _native->owner.clear();
  auto release = [native = std::move(_native)]() mutable {
    removeWindow(native);
    if (native->settings != nullptr) {
      native->settings.ColorValuesChanged(native->colorValuesChanged);
    }
    native->closedRevoker.revoke();
    native->sizeChanged.revoke();
    native->menuSizeChanged.revoke();
    native->toolbarSizeChanged.revoke();
    native->loaded.revoke();
    native->actualThemeChanged.revoke();
    native->previewKeyDown.revoke();
    native->xamlRootChanged.revoke();
    if (!native->closed && native->window != nullptr) {
      native->window.Close();
    }
    native.reset();
    if (openWindows().empty()) {
      GestureTracker::forgetPresses();
    }
  };
  if (onUIThread()) {
    release();
  } else {
    releaseOnUIThread(std::move(release));
  }
}

double HybridWindow::systemScale() const {
  auto xamlRoot = _native->host.XamlRoot();
  if (xamlRoot != nullptr) {
    return xamlRoot.RasterizationScale();
  }
  return GetDpiForWindow(_native->hwnd) / 96.0;
}

void HybridWindow::resizeClient(double width, double height) {
  // width/height are points; the emulated test scale multiplies like a real DPI does.
  const double scale = GetDpiForWindow(_native->hwnd) / 96.0 * _native->testScale;
  _native->window.AppWindow().ResizeClient(
      winrt::Windows::Graphics::SizeInt32{static_cast<int32_t>(std::lround(width * scale)), static_cast<int32_t>(std::lround(height * scale))});
}

void HybridWindow::setTestScale(double scale) {
  // Like WM_DPICHANGED: keep the size in points, grow the window by the ratio.
  const double previous = _native->testScale;
  const bool laidOut = _native->host.ActualWidth() > 0;
  const double width = laidOut ? _native->host.ActualWidth() / previous : defaultWidth;
  const double height = laidOut ? _native->host.ActualHeight() / previous : defaultHeight;
  _native->testScale = scale;
  if (!_native->auxiliary) {
    WinContext::setTestScale(scale);
  }
  auto root = _controller->rootView()->native().element;
  if (scale == 1.0) {
    root.RenderTransform(nullptr);
  } else {
    media::ScaleTransform transform;
    transform.ScaleX(scale);
    transform.ScaleY(scale);
    root.RenderTransform(transform);
  }
  updateScale();
  resizeClient(width, height);
  // The root's size in points follows the new scale now: if the window cannot grow (a capped or maximized window, or one
  // already that size in pixels), no SizeChanged comes to do it.
  if (laidOut) {
    hostSizeChanged();
  }
}

void HybridWindow::updateScale() {
  auto xamlRoot = _native->host.XamlRoot();
  // A window created hidden may have a layout tree before WinUI attaches a XamlRoot. Use its HWND
  // DPI until Loaded, without treating other detached views as members of the same window.
  const double scale = systemScale() * _native->testScale;
  if (!(scale > 0)) return;
  if (xamlRoot != nullptr) {
    _controller->rootView()->native().element.RasterizationScale(scale);
  }
  if (!_native->auxiliary) {
    WinContext::setScale(scale);
  }
  const auto& rootView = _controller->rootView();
  if (scale == rootView->displayScale()) {
    return;
  }
  rootView->setDisplayScale(scale);
  // Sheets have their own layout roots. The host controller's size notification won't lay them out.
  WinContext::forEachView([&](WinView& view) {
    if (xamlRoot != nullptr && view.displayScale() != scale && view.native().element.XamlRoot() == xamlRoot) {
      view.setDisplayScale(scale);
      if (view.fillsAvailableSize() && !view.parentView()) {
        view.invalidateLayout();
      }
    }
  });
  // Starlight snaps frames to the new pixel grid on the next layout pass.
  _controller->notifySizeChanged();
}

std::shared_ptr<HybridScreenSpec> HybridWindow::getScreen() {
  return std::make_shared<WinScreen>(_native->hwnd, _controller->rootView()->displayScale());
}

HybridWindow::Placement HybridWindow::placement() const {
  WINDOWPLACEMENT current{sizeof(WINDOWPLACEMENT)};
  if (!GetWindowPlacement(_native->hwnd, &current)) {
    return {};
  }
  const auto& frame = current.rcNormalPosition;
  Placement placement{frame.left, frame.top, frame.right, frame.bottom};
  placement.minimized = current.showCmd == SW_SHOWMINIMIZED || IsIconic(_native->hwnd);
  placement.maximized = placement.minimized ? (current.flags & WPF_RESTORETOMAXIMIZED) != 0 : current.showCmd == SW_SHOWMAXIMIZED;
  RECT shown{};
  if (GetWindowRect(_native->hwnd, &shown)) {
    placement.shownLeft = shown.left;
    placement.shownTop = shown.top;
    placement.shownRight = shown.right;
    placement.shownBottom = shown.bottom;
  }
  return placement;
}

void HybridWindow::setNextPlacement(std::optional<Placement> placement) {
  nextPlacement = placement;
}

void HybridWindow::makeKeyAndVisible() {
  const auto placement = _native->auxiliary ? std::nullopt : std::exchange(nextPlacement, std::nullopt);
  if (placement.has_value() && placement->right > placement->left) {
    // Shown in place, not first at the default position. The frame is in workspace coordinates, as it was read.
    WINDOWPLACEMENT target{sizeof(WINDOWPLACEMENT)};
    target.showCmd = placement->minimized ? SW_SHOWMINNOACTIVE : placement->maximized ? SW_SHOWMAXIMIZED : SW_SHOWNORMAL;
    target.flags = placement->minimized && placement->maximized ? WPF_RESTORETOMAXIMIZED : 0;
    target.rcNormalPosition = {placement->left, placement->top, placement->right, placement->bottom};
    SetWindowPlacement(_native->hwnd, &target);
    const RECT shown{placement->shownLeft, placement->shownTop, placement->shownRight, placement->shownBottom};
    if (!placement->minimized && !placement->maximized && shown.right > shown.left) {
      // Again, now that the window is on its monitor: moving it there from one with another DPI rescaled the frame
      // (WM_DPICHANGED). A snapped window also returns to its snapped frame, which is not its restored one.
      SetWindowPos(_native->hwnd, nullptr, shown.left, shown.top, shown.right - shown.left, shown.bottom - shown.top,
                   SWP_NOZORDER | SWP_NOACTIVATE);
    }
    if (placement->minimized) {
      // A minimized window stays minimized and in the background: activating it would restore it.
      return;
    }
  }
  _native->window.Activate();
}

ListenerSubscription HybridWindow::addOnClosedListener(const Callback<void()>& listener) {
  const int id = _nextClosedListener++;
  _closedListeners->emplace(id, listener);
  std::weak_ptr<std::map<int, Callback<void()>>> weak = _closedListeners;
  return ListenerSubscription(Callback<void()>::make([weak, id] {
    if (auto listeners = weak.lock()) {
      listeners->erase(id);
    }
  }));
}

void HybridWindow::notifyClosed() {
  runClosedListeners(*_closedListeners);
}

void HybridWindow::close() {
  if (!_native->closed) {
    _native->window.Close();
  }
}

} // namespace margelo::nitro::renderer
