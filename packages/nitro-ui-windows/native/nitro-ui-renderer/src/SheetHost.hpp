// Sheets: content shown over a window's content, the way UIKit presents a page sheet. Used by
// ViewController.present and by NavigationStack's modal screens.
#pragma once

#include "WinUI.hpp"
#include <functional>
#include <memory>
#include <optional>
#include <string>
#include <vector>

namespace margelo::nitro::renderer {

/** How a sheet looks. */
struct SheetOptions {
  /** The header's title, and the sheet's UI Automation name. */
  std::string title;
  /** Whether the sheet shows its header (the title and a Close button). */
  bool headerShown = false;
  /** The header's title and Close button color (`0xRRGGBBAA`), or the system's. */
  std::optional<double> headerTint;
  /** The sheet's height as a fraction of the window's (iOS detents), or the large detent. */
  std::optional<double> detent;
  bool grabberVisible = false;
  /** The top corners' radius in points, or the system's. */
  std::optional<double> cornerRadius;
};

/**
 An in-window overlay: a dimmed layer over the window's content (a click on it asks to dismiss), and a sheet rising from
 the bottom with the content. While a sheet is open, Tab stays inside it and keyboard focus moves into it; closing it
 gives focus back to what had it, if that is still in the window. Escape asks to dismiss the topmost sheet (Window.cpp).
 Opening and closing animate unless Windows' animation effects are off; a transition still running when the JS runtime
 is torn down (a reload or the exit) finishes at once, so its completion runs exactly once, while the runtime exists.

 UI thread only. A sheet holds its XAML until `close` finishes.
 */
class SheetHost : public std::enable_shared_from_this<SheetHost> {
public:
  /** `width` and `height` in points: the area the content gets. */
  using SizeHandler = std::function<void(double width, double height)>;

  /** A sheet over the content of the window that `anchor` is shown in, or null if it is in none. */
  static std::shared_ptr<SheetHost> create(const mux::UIElement& anchor);
  ~SheetHost();

  /**
   Shows `content`, sized to the sheet's content area (`onSize` hears of each size), above every sheet already open in
   the window. `shown` runs once the opening finished.
   */
  void show(const mux::FrameworkElement& content, SizeHandler onSize, bool animated, std::function<void()> shown);
  /** Closes the sheet and takes the content out; `closed` runs once it finished (at once if it is not open). */
  void close(bool animated, std::function<void()> closed);
  void setOptions(const SheetOptions& options);
  /** Called when the user asks to dismiss: Escape, a click outside the sheet, or the Close button. */
  void setOnDismissRequest(std::function<void()> onDismissRequest);
  bool isOpen() const {
    return _open;
  }
  /** The content area's size in points. */
  std::pair<double, double> contentSize() const;
  mux::FrameworkElement sheetElement() const;

  /** Asks the topmost open sheet in the window whose content grid is `host` to dismiss. Returns whether one is open. */
  static bool requestDismissTopmost(const mux::Controls::Grid& host);
  /** Whether `element` is inside an open sheet: its depth among the open sheets of its window (1 for the lowest), or 0. */
  static int sheetLayer(const mux::UIElement& element);
  /** The `sheetLayer` of the topmost open sheet (not closing) in the window whose content grid is `host`, or 0. */
  static int topLayer(const mux::Controls::Grid& host);
  /** Sheets open now, and transitions still running. For tests. */
  static size_t openCount();
  static size_t transitionCount();
  /** Ends every running transition now, running its completion: at a reload or the exit, while the runtime exists. */
  static void finishAllTransitions();

private:
  explicit SheetHost(mux::Controls::Grid host);
  void build();
  void layout();
  void applyOptions();
  void requestDismiss();
  void startTransition(bool opening, bool animated, std::function<void()> done);
  void finishTransition();
  void removeOverlay();

  mux::Controls::Grid _host{nullptr};
  mux::Controls::Grid _overlay{nullptr};
  mux::Controls::Border _dim{nullptr};
  mux::Controls::Grid _sheet{nullptr};
  mux::Controls::Border _grabber{nullptr};
  mux::Controls::Grid _header{nullptr};
  mux::Controls::TextBlock _title{nullptr};
  mux::Controls::Button _closeButton{nullptr};
  mux::Controls::Grid _contentArea{nullptr};
  mux::FrameworkElement _content{nullptr};
  winrt::weak_ref<mux::DependencyObject> _previousFocus;
  mux::FrameworkElement::SizeChanged_revoker _hostSizeChanged;
  mux::FrameworkElement::SizeChanged_revoker _contentAreaSizeChanged;
  mux::UIElement::Tapped_revoker _dimTapped;
  mux::Controls::Primitives::ButtonBase::Click_revoker _closeClicked;
  winrt::Microsoft::UI::Dispatching::DispatcherQueueTimer _timer{nullptr};
  std::function<void()> _transitionDone;
  SizeHandler _onSize;
  std::function<void()> _onDismissRequest;
  SheetOptions _options;
  bool _open = false;
  bool _closing = false;
  double _lastWidth = -1;
  double _lastHeight = -1;
};

} // namespace margelo::nitro::renderer
