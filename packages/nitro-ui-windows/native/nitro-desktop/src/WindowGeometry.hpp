#pragma once

#include <NitroDesktop/DesktopWindowOptions.hpp>
#include <NitroDesktop/WindowFrame.hpp>
#include <windows.h>
#include <limits>
#include <optional>
#include <string>

namespace margelo::nitro::desktop {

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

  /** Cache normal placement as the window moves. Only write to disk when it closes. */
  void remember() noexcept;
  void save() noexcept;

private:
  void place(const WindowFrame& frame, double scale, bool move);
  void applyLimits();

  HWND _hwnd = nullptr;
  double _minWidth = 0;
  double _minHeight = 0;
  double _maxWidth = std::numeric_limits<double>::infinity();
  double _maxHeight = std::numeric_limits<double>::infinity();
  std::wstring _autosaveKey;
  std::wstring _autosaveName;
  std::optional<WindowFrame> _normal;
};

} // namespace margelo::nitro::desktop
