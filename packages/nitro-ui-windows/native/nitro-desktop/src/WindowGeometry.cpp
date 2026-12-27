#include "WindowGeometry.hpp"
#include "WinUI.hpp"
#include <NitroDesktop/HybridDesktopApp.hpp>
#include <algorithm>
#include <cmath>
#include <cstdio>
#include <stdexcept>
#include <vector>

const wchar_t* nitroWindowsAppId();

namespace margelo::nitro::desktop {
namespace {

struct Metrics {
  double scale;
  WindowFrame frame;
  LONG extraWidth;
  LONG extraHeight;
};

// WinUI can extend content under the caption, so measure the nonclient area of this particular window.
std::optional<Metrics> tryMeasure(HWND hwnd) noexcept {
  RECT outer{}, client{};
  const auto dpi = GetDpiForWindow(hwnd);
  if (!dpi || !GetWindowRect(hwnd, &outer) || !GetClientRect(hwnd, &client)) return std::nullopt;
  const double scale = dpi / 96.0;
  return Metrics{scale, WindowFrame(outer.left / scale, outer.top / scale, client.right / scale, client.bottom / scale),
                 outer.right - outer.left - client.right, outer.bottom - outer.top - client.bottom};
}

Metrics measure(HWND hwnd) {
  const auto current = tryMeasure(hwnd);
  if (!current) throw std::runtime_error("Could not measure the window.");
  return *current;
}

bool positive(double n) { return n > 0 && std::isfinite(n); }

// Leave room for nonclient pixels and for adding the size to the origin in Win32's signed RECT.
constexpr LONG pixelLimit = std::numeric_limits<LONG>::max() / 4;

LONG pixels(double points, double scale) {
  const auto scaled = points * scale;
  if (std::abs(scaled) > pixelLimit || !std::isfinite(scaled)) throw std::invalid_argument("Window geometry is out of range.");
  return std::lround(scaled);
}

LONG contentPixels(double size, double scale) {
  return std::max<LONG>(1, pixels(size, scale));
}

bool contains(const WindowFrame& bounds, double x, double y) {
  return x >= bounds.x && x < bounds.x + bounds.width && y >= bounds.y && y < bounds.y + bounds.height;
}

// getScreens expresses each monitor's coordinates at its own DPI. Where point ranges overlap, prefer
// the current display scale so setFrame(getFrame()) does not jump to a different monitor.
double targetScale(const std::vector<DisplayInfo>& screens, double x, double y, double current) {
  double scale = current;
  for (const auto& screen : screens) {
    if (contains(screen.frame, x, y)) {
      scale = screen.scaleFactor;
      if (scale == current) break;
    }
  }
  return scale;
}

} // namespace

void WindowGeometry::initialize(HWND hwnd, const DesktopWindowOptions& options) {
  _hwnd = hwnd;
  const auto limit = [](std::optional<double> value, double fallback) {
    return value && std::isfinite(*value) ? std::max(1.0, *value) : fallback;
  };
  _minWidth = limit(options.minWidth, 0);
  _minHeight = limit(options.minHeight, 0);
  _maxWidth = limit(options.maxWidth, _maxWidth);
  _maxHeight = limit(options.maxHeight, _maxHeight);
  const auto screens = HybridDesktopApp::getScreens();
  const auto primary = std::find_if(screens.begin(), screens.end(), [](const DisplayInfo& screen) { return screen.isPrimary; });
  if (primary == screens.end()) throw std::runtime_error("Could not locate the primary display.");

  if (options.frameAutosaveName && !options.frameAutosaveName->empty()) {
    // Only the app ID goes into the key path. The user-supplied name is one registry value.
    _autosaveKey = std::wstring(L"Software\\NitroUI\\") + nitroWindowsAppId() + L"\\WindowFrames";
    const auto name = winrt::to_hstring(*options.frameAutosaveName);
    _autosaveName.assign(name.c_str(), name.size());
    if (_autosaveName.find(L'\0') != std::wstring::npos || _autosaveName.size() > 16383) {
      throw std::invalid_argument("Invalid window frame autosave name.");
    }
    WindowFrame saved(0, 0, 0, 0);
    DWORD size = sizeof(saved);
    if (RegGetValueW(HKEY_CURRENT_USER, _autosaveKey.c_str(), _autosaveName.c_str(), RRF_RT_REG_BINARY,
                     nullptr, &saved, &size) == ERROR_SUCCESS &&
        size == sizeof(saved) && positive(saved.width) && positive(saved.height)) {
      // Ignore stale placement after a monitor disappears. Keep the top of the window reachable.
      for (const auto& screen : screens) {
        if (contains(screen.visibleFrame, saved.x + saved.width / 2, saved.y) &&
            saved.width * screen.scaleFactor <= pixelLimit && saved.height * screen.scaleFactor <= pixelLimit) {
          place(saved, screen.scaleFactor, true);
          remember();
          return;
        }
      }
    }
  }

  const double width = positive(options.width.value_or(0)) ? *options.width : 640;
  const double height = positive(options.height.value_or(0)) ? *options.height : 480;
  const auto& work = primary->visibleFrame;
  const auto current = measure(hwnd);
  const double x = work.x + (work.width - std::max(_minWidth, std::min(width, _maxWidth)) - current.extraWidth / current.scale) / 2;
  const double y = work.y + (work.height - std::max(_minHeight, std::min(height, _maxHeight)) - current.extraHeight / current.scale) / 2;
  WindowFrame initial(options.x && std::isfinite(*options.x) ? *options.x : x,
                      options.y && std::isfinite(*options.y) ? *options.y : y, width, height);
  place(initial, targetScale(screens, initial.x, initial.y, primary->scaleFactor), true);
  remember();
}

WindowFrame WindowGeometry::frame() const {
  if (IsIconic(_hwnd) && _normal) return *_normal;
  return measure(_hwnd).frame;
}

void WindowGeometry::place(const WindowFrame& target, double scale, bool move) {
  const auto width = std::max(_minWidth, std::min(target.width, _maxWidth));
  const auto height = std::max(_minHeight, std::min(target.height, _maxHeight));
  const auto left = pixels(target.x, scale);
  const auto top = pixels(target.y, scale);
  const auto flags = SWP_NOACTIVATE | SWP_NOZORDER | SWP_NOOWNERZORDER | (move ? 0 : SWP_NOMOVE);
  const auto current = measure(_hwnd);
  const auto resize = [&](const Metrics& metrics) {
    const auto w = contentPixels(width, metrics.scale) + metrics.extraWidth;
    const auto h = contentPixels(height, metrics.scale) + metrics.extraHeight;
    if (!SetWindowPos(_hwnd, nullptr, left, top, w, h, flags)) throw std::runtime_error("Could not set the window frame.");
  };
  resize(current);
  // Crossing monitors delivers WM_DPICHANGED synchronously. Account for both the new DPI and new caption.
  if (IsWindow(_hwnd) && GetDpiForWindow(_hwnd) / 96.0 != current.scale) resize(measure(_hwnd));
}

void WindowGeometry::setFrame(const WindowFrame& frame) {
  if (!std::isfinite(frame.x) || !std::isfinite(frame.y) || !positive(frame.width) || !positive(frame.height)) {
    throw std::invalid_argument("Window frame must have finite coordinates and positive dimensions.");
  }
  double scale = GetDpiForWindow(_hwnd) / 96.0;
  if (GetSystemMetrics(SM_CMONITORS) > 1) scale = targetScale(HybridDesktopApp::getScreens(), frame.x, frame.y, scale);
  place(frame, scale, true);
}

void WindowGeometry::setSize(double width, double height) {
  if (!positive(width) || !positive(height)) throw std::invalid_argument("Window size must have positive finite dimensions.");
  place(WindowFrame(0, 0, width, height), GetDpiForWindow(_hwnd) / 96.0, false);
}

void WindowGeometry::setPosition(double x, double y) {
  if (!std::isfinite(x) || !std::isfinite(y)) throw std::invalid_argument("Window position must have finite coordinates.");
  const auto current = frame();
  setFrame(WindowFrame(x, y, current.width, current.height));
}

void WindowGeometry::setMinSize(double width, double height) {
  if (!std::isfinite(width) || !std::isfinite(height) || width < 0 || height < 0) {
    throw std::invalid_argument("Window minSize must have nonnegative finite dimensions.");
  }
  const double scale = GetDpiForWindow(_hwnd) / 96.0;
  if (width * scale > pixelLimit || height * scale > pixelLimit) throw std::invalid_argument("Window minSize is out of range.");
  _minWidth = width;
  _minHeight = height;
  applyLimits();
}

void WindowGeometry::setMaxSize(double width, double height) {
  if (!(width > 0 && height > 0)) {
    throw std::invalid_argument("Window maxSize must have positive dimensions (Infinity removes the limit).");
  }
  _maxWidth = width;
  _maxHeight = height;
  applyLimits();
}

void WindowGeometry::applyLimits() {
  if (IsIconic(_hwnd) || IsZoomed(_hwnd)) return;
  const auto current = frame();
  if (current.width < _minWidth || current.width > _maxWidth || current.height < _minHeight || current.height > _maxHeight) {
    setSize(current.width, current.height);
  }
}

void WindowGeometry::constrain(MINMAXINFO& limits) const noexcept {
  if (!_hwnd || IsIconic(_hwnd)) return;
  const auto current = tryMeasure(_hwnd);
  if (!current) return;
  const auto constrainAxis = [&](LONG& minimum, LONG& maximum, double min, double max, LONG extra) {
    if (min > 0 && min * current->scale <= pixelLimit) minimum = std::max(minimum, contentPixels(min, current->scale) + extra);
    if (max * current->scale <= pixelLimit) maximum = std::min(maximum, contentPixels(max, current->scale) + extra);
    maximum = std::max(minimum, maximum);
  };
  constrainAxis(limits.ptMinTrackSize.x, limits.ptMaxTrackSize.x, _minWidth, _maxWidth, current->extraWidth);
  constrainAxis(limits.ptMinTrackSize.y, limits.ptMaxTrackSize.y, _minHeight, _maxHeight, current->extraHeight);
}

void WindowGeometry::remember() noexcept {
  if (!_hwnd || IsIconic(_hwnd) || IsZoomed(_hwnd)) return;
  const auto current = tryMeasure(_hwnd);
  if (current && positive(current->frame.width) && positive(current->frame.height)) _normal = current->frame;
}

void WindowGeometry::save() noexcept {
  if (_autosaveName.empty() || !_normal) return;
  const auto result = RegSetKeyValueW(HKEY_CURRENT_USER, _autosaveKey.c_str(), _autosaveName.c_str(), REG_BINARY,
                                      &*_normal, sizeof(WindowFrame));
  if (result != ERROR_SUCCESS) std::fprintf(stderr, "Could not save the window frame (Windows error %ld).\n", result);
}

} // namespace margelo::nitro::desktop
