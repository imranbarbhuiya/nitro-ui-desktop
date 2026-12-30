// Sheets: content shown over a window's content, the way UIKit presents a page sheet. Used by
// ViewController.present and by NavigationStack's modal screens.
#pragma once

#include "WinUI.hpp"
#include <winrt/Microsoft.UI.Composition.h>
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
  /** The height the sheet opens at, as a fraction of the window's (iOS detents), or the large detent. */
  std::optional<double> detent;
  bool grabberVisible = false;
  /** The top corners' radius in points, or the system's. */
  std::optional<double> cornerRadius;
  /**
   Every height the user can drag the sheet to, as fractions of the window's, lowest first. With two or more, dragging
   the sheet's top (its grabber strip and header) moves it between them, and down past the lowest asks to dismiss.
   */
  std::vector<double> detents;
};

/**
 An in-window overlay: a dimmed layer over the window's content (a click on it asks to dismiss), and a sheet rising from
 the bottom with the content. While a sheet is open it is modal: Tab stays inside it, keyboard focus moves into it (unless
 something in it took focus already) and cannot be put on anything under it (a programmatic focus there, or the window
 moving focus on when the focused element goes, lands on the sheet), what is under it leaves the UI Automation tree
 (NitroPanel.cpp) and the back actions of navigators under it do nothing (`covered`). Closing it gives focus back to what
 had it, if that is still in the window. Escape asks to dismiss the topmost sheet (Window.cpp).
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
  /** The topmost open sheet (not closing) of the window `element` is shown in, or null. For tests. */
  static std::shared_ptr<SheetHost> topmostOf(const mux::UIElement& element);
  /** The sheet's height for `fraction` of the window's: at least 120 points (or the window's height), at most the window's less the top gap. */
  double heightFor(double fraction) const;
  /** The strip at the sheet's top that holds its grabber, which a drag moves the sheet by. For tests. */
  mux::FrameworkElement dragHandle() const;
  /** The detent the sheet is at (a fraction of the window's height), and whether a drag or its settling runs. For tests. */
  std::optional<double> currentDetent() const {
    return _detent;
  }
  bool dragging() const {
    return _drag.has_value() || _settleTimer != nullptr;
  }
  /** How far down (points) the latest closing started from: 0, or where a drag to dismiss left the sheet. For tests. */
  double closingFrom() const {
    return _closingFrom;
  }

  /** Asks the topmost open sheet in the window whose content grid is `host` to dismiss. Returns whether one is open. */
  static bool requestDismissTopmost(const mux::Controls::Grid& host);
  /** Whether `element` is inside an open sheet: its depth among the open sheets of its window (1 for the lowest), or 0. */
  static int sheetLayer(const mux::UIElement& element);
  /** The `sheetLayer` of the topmost open sheet (not closing) in the window whose content grid is `host`, or 0. */
  static int topLayer(const mux::Controls::Grid& host);
  /**
   Whether an open sheet (not closing) of the window `element` is shown in lies above it: the topmost sheet's content is
   the only part of the window the user can reach.
   */
  static bool covered(const mux::UIElement& element);
  /**
   Whether `element` is in the visual tree of a window's content. An element taken out may keep its XamlRoot, and
   IsLoaded() can be false for one that is mounted and laid out.
   */
  static bool inWindow(const mux::UIElement& element);
  /** `inWindow`, and neither the element nor an ancestor is collapsed. */
  static bool isShown(const mux::UIElement& element);
  /** Sheets open now, transitions still running, and of those the ones that animate. For tests. */
  static size_t openCount();
  static size_t transitionCount();
  static size_t animatingCount();
  /** Ends every running transition now, running its completion: at a reload or the exit, while the runtime exists. */
  static void finishAllTransitions();
  /** Ends at once the closing of a sheet that shows `content` (its close completes), so the content can be shown again. */
  static void finishClosing(const mux::UIElement& content);

private:
  struct DragEvents {
    mux::UIElement::PointerPressed_revoker pressed;
    mux::UIElement::PointerMoved_revoker moved;
    mux::UIElement::PointerReleased_revoker released;
    mux::UIElement::PointerCaptureLost_revoker lost;
    mux::UIElement::PointerCanceled_revoker canceled;
  };

  explicit SheetHost(mux::Controls::Grid host);
  void build();
  void layout();
  void applyOptions();
  void requestDismiss();
  bool draggable() const;
  void listenForDrags(const mux::UIElement& element, DragEvents& events);
  /**
   Moves the sheet a detent up (`direction` 1) or down (-1), animated; from the highest up to the lowest if `wrap`. For
   the keyboard and UI Automation.
   */
  void stepDetent(int direction, bool wrap);
  /** The Resize button's UI Automation status: which of the detents the sheet is at. */
  void updateResizeStatus();
  void dragStarted(const mux::UIElement& source, const mux::Input::PointerRoutedEventArgs& args);
  void dragMoved(const mux::Input::PointerRoutedEventArgs& args);
  /** `time` is the ending input's PointerPoint timestamp. */
  void dragEnded(bool cancelled, uint64_t time);
  /** Moves the sheet from `from` points tall to `detent`'s height, animated unless Windows' animation effects are off. */
  void settle(double from, double detent);
  void finishSettling();
  void startTransition(bool opening, bool animated, std::function<void()> done);
  void finishTransition();
  void removeOverlay();
  /** The topmost open sheet (not closing) in the window whose content grid is `host`, or null. */
  static std::shared_ptr<SheetHost> topmost(const mux::Controls::Grid& host);
  /** The sheets of `host` under the topmost one stop taking input: their Close buttons are disabled. */
  static void updateCoverage(const mux::Controls::Grid& host);
  /** Raises UI Automation events on the existing peers of the layers of `host` whose reach changed since the last call. */
  static void announceCoverage(const mux::Controls::Grid& host);
  /** A focus about to move to something under this sheet moves to the sheet instead, while it is the topmost one. */
  void keepFocus(const mux::Input::GettingFocusEventArgs& args);

  mux::Controls::Grid _host{nullptr};
  mux::Controls::Grid _overlay{nullptr};
  mux::Controls::Border _dim{nullptr};
  mux::Controls::Grid _sheet{nullptr};
  mux::Controls::Grid _handle{nullptr};
  mux::Controls::Border _grabber{nullptr};
  /** Fills the grabber's strip: the keyboard's and UI Automation's way between the detents (pointer input goes to the strip). */
  mux::Controls::Button _resize{nullptr};
  mux::Controls::Primitives::ButtonBase::Click_revoker _resizeClicked;
  mux::UIElement::KeyDown_revoker _resizeKeyDown;
  mux::Controls::Grid _header{nullptr};
  mux::Controls::TextBlock _title{nullptr};
  mux::Controls::Button _closeButton{nullptr};
  mux::Controls::Grid _contentArea{nullptr};
  mux::FrameworkElement _content{nullptr};
  winrt::weak_ref<mux::DependencyObject> _previousFocus;
  mux::FrameworkElement::SizeChanged_revoker _hostSizeChanged;
  mux::FrameworkElement::SizeChanged_revoker _contentAreaSizeChanged;
  mux::UIElement::Tapped_revoker _dimTapped;
  mux::UIElement::GettingFocus_revoker _hostGettingFocus;
  mux::Controls::Primitives::ButtonBase::Click_revoker _closeClicked;
  winrt::Microsoft::UI::Dispatching::DispatcherQueueTimer _timer{nullptr};
  std::function<void()> _transitionDone;
  /** Which transition the timer belongs to: a tick queued before it was stopped does not end the next one. */
  uint64_t _transition = 0;
  bool _animating = false;
  SizeHandler _onSize;
  std::function<void()> _onDismissRequest;
  SheetOptions _options;
  /** The detent the sheet is at: the one it opened at, or the one the user dragged it to. */
  std::optional<double> _detent;
  /** A drag of the sheet's top: its pointer, where it started (window points, the sheet's height) and its latest moves. */
  struct Drag {
    uint32_t pointer = 0;
    double startY = 0;
    double startHeight = 0;
    double height = 0;
    double lastY = 0;
    /** A PointerPoint timestamp, in microseconds. */
    uint64_t lastTime = 0;
    double velocity = 0;
  };
  std::optional<Drag> _drag;
  DragEvents _handleEvents;
  DragEvents _headerEvents;
  winrt::Microsoft::UI::Dispatching::DispatcherQueueTimer _settleTimer{nullptr};
  winrt::Microsoft::UI::Composition::CompositionAnimation _settleAnimation{nullptr};
  /** The sheet's height while it settles: the drag's when it shrinks (it moves down, then takes its height), else the detent's. */
  double _settleHeight = 0;
  double _closingFrom = 0;
  bool _open = false;
  bool _closing = false;
  double _lastWidth = -1;
  double _lastHeight = -1;
};

} // namespace margelo::nitro::renderer
