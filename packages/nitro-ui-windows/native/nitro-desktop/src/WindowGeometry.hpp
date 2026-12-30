#pragma once

#include <NitroDesktop/DisplayInfo.hpp>
#include <NitroDesktop/HybridDesktopWindow.hpp>
#include <NitroDesktop/WindowFrame.hpp>
#include <windows.h>
#include <limits>
#include <optional>
#include <string>
#include <vector>

namespace margelo::nitro::desktop {

/**
 The scale of the display `x` and `y`, in points, are on. getScreens expresses each monitor's coordinates at its own DPI:
 where point ranges overlap, the `current` display scale wins, so setFrame(getFrame()) does not jump to a different monitor.
 */
double targetScale(const std::vector<DisplayInfo>& screens, double x, double y, double current);

/** Content sizes and outer top-left positions in points. The HWND belongs to the window. */
class WindowGeometry {
public:
  void initialize(HWND hwnd, const DesktopWindowOptions& options);
  WindowFrame frame() const;
  void setFrame(const WindowFrame& frame);
  void setSize(double width, double height);
  void setPosition(double x, double y);
  void setMinSize(double width, double height);
  void setMaxSize(double width, double height);
  void constrain(MINMAXINFO& limits) const noexcept;

  /** Apply pending changes after the presenter or Win32 has finished restoring the window. */
  void setFullscreen(bool fullscreen) noexcept;
  void applyRestoredFrame();

  /** Cache normal placement as the window moves. Only write to disk when it closes. */
  void remember() noexcept;
  void save() noexcept;

private:
  struct NormalFrame {
    WindowFrame frame{0, 0, 0, 0};
    double scale = 1;
    wchar_t device[CCHDEVICENAME]{};
  };

  bool normal() const noexcept;
  double normalScale() const noexcept;
  WindowFrame normalFrame() const;
  void rememberMonitor(HMONITOR monitor) noexcept;
  void place(const WindowFrame& frame, double scale, bool move);
  void applyLimits();

  HWND _hwnd = nullptr;
  double _minWidth = 0;
  double _minHeight = 0;
  double _maxWidth = std::numeric_limits<double>::infinity();
  double _maxHeight = std::numeric_limits<double>::infinity();
  std::wstring _autosaveKey;
  std::wstring _autosaveName;
  NormalFrame _normal;
  bool _fullscreen = false;
  bool _pending = false;
};

} // namespace margelo::nitro::desktop
