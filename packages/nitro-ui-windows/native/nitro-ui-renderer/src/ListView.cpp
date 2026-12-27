#include "Gestures.hpp"
#include "LayoutRequests.hpp"
#include "ListModel.hpp"
#include "NativeElement.hpp"
#include "ScrollFollow.hpp"
#include <NitroModules/GlobalErrorHandler.hpp>
#include <NitroUIRenderer/HybridAnimator.hpp>
#include <NitroUIRenderer/HybridListView.hpp>
#include <algorithm>
#include <atomic>
#include <chrono>
#include <cmath>
#include <cstdarg>
#include <cstdio>
#include <stdexcept>
#include <utility>
#include <winrt/Microsoft.UI.Composition.h>
#include <winrt/Microsoft.UI.Xaml.Hosting.h>

namespace margelo::nitro::renderer {

namespace controls = mux::Controls;
namespace automation = mux::Automation;
using winrt::Windows::Foundation::IInspectable;

namespace {

/** UI thread only. */
HybridListView::Stats listStats;
/** A cell is finalized on the JS runtime's thread: these two counters are atomic. */
std::atomic<size_t> cellsCreated{0};
std::atomic<size_t> cellsLive{0};
/** Errors reported from the lists' handlers (reportError), from whichever thread caught them. */
std::atomic<size_t> errorsReported{0};
/** The test's trace (HybridListView::setTrace). UI thread only. */
std::function<void(const HybridListView&, const std::string&)> traceSink;
/** The test's added cost per render (HybridListView::setRenderCost), in ms. UI thread only. */
double renderCost = 0;

/** Inserted rows fade in, deleted ones fade out and moved ones slide, for as long as on macOS. */
constexpr double kAnimationSeconds = 0.2;
/**
 Most bind passes per sync. Each pass binds the rows the previous pass's measurements brought into the viewport, and
 stops once none are missing (macOS).
 */
constexpr int kMaxBindPasses = 48;
/** How many times a programmatic scroll the ScrollViewer clamped (its extent was not updated yet) is asked again. */
constexpr int kPendingRetries = 3;
/**
 Most rows one list renders in one turn of the UI thread, whatever syncs the turn runs. Rows that need more (thousands of
 rows thinner than a point in view, every row again after the list's width changed) bind over the next turns, so no turn
 blocks the UI thread. Rows with an explicit extent of 0 get no cell at all.
 */
constexpr int kMaxBindsPerTurn = 256;
/**
 Most cells one list has at once. A viewport of rows thinner than a point, or of rows that measured themselves to 0 after
 they were bound, would otherwise need a cell for each; past this the rows in view nearest its start have cells, and the
 rest show nothing (Metrics::overCap).
 */
constexpr size_t kMaxActiveCells = 512;
/**
 The cells sit in a Canvas (the window) placed at a multiple of this many points in the content, at their offsets from
 it. WinUI keeps positions in 32-bit floats: a row's offset in a content millions of points long would round to half a
 point or more, and rows would overlap or leave seams (at 150% and other scales). The window's own place is exact (a
 multiple of 4 points lands on a physical pixel at every scale in steps of 25%), and the rows' offsets in it are small.
 */
constexpr double kWindowStep = 16384;
/** The window moves once a row to place is further than this from it. */
constexpr double kWindowReach = 65536;
/**
 Content longer than this is reported: 2^24, past which a 32-bit float no longer holds every whole point, so the
 ScrollViewer itself scrolls in steps of two points and more.
 */
constexpr double kPreciseLength = 16'777'216;

void reportError() {
  ++errorsReported;
  GlobalErrorHandler::reportError(ErrorSource::UICallback, std::current_exception());
}

/** The list's XAML and handlers, released with the rest of the view's XAML on the UI thread. */
struct ListNative {
  controls::ScrollViewer scroller{nullptr};
  controls::Canvas content{nullptr};
  /** The Canvas the cells are in, inside `content` (kWindowStep). */
  controls::Canvas window{nullptr};
  controls::RefreshContainer refresh{nullptr};
  controls::ProgressRing ring{nullptr};
  controls::ScrollViewer::ViewChanging_revoker viewChanging;
  controls::ScrollViewer::ViewChanged_revoker viewChanged;
  controls::ScrollViewer::DirectManipulationStarted_revoker manipulation;
  controls::ScrollViewer::DirectManipulationCompleted_revoker manipulationCompleted;
  mux::UIElement::KeyDown_revoker keyDown;
  mux::FrameworkElement::Loaded_revoker loaded;
  mux::FrameworkElement::Unloaded_revoker unloaded;
  controls::RefreshContainer::RefreshRequested_revoker refreshRequested;
  /** Added for handled events too: the ScrollViewer handles the wheel and the scroll keys, the scroll bars presses. */
  IInspectable wheel{nullptr};
  IInspectable pressed{nullptr};
  /** A press ends (released, or the capture lost): one on a scroll bar no longer moves the view. */
  IInspectable released{nullptr};
  IInspectable keys{nullptr};
  /** The running snapshot animations, stopped when they end or another snapshot comes. */
  winrt::Microsoft::UI::Dispatching::DispatcherQueueTimer timer{nullptr};
  std::vector<std::pair<mux::UIElement, winrt::Microsoft::UI::Composition::CompositionAnimation>> animations;
  /** The rest check (HybridListView::restCheck), restarted at each of the user's inputs and the view's events. */
  winrt::Microsoft::UI::Dispatching::DispatcherQueueTimer rest{nullptr};

  /** Stops the running animations of one cell (it goes back to its pool, and may show another row next). */
  void stopAnimationsOf(const mux::UIElement& element) {
    std::erase_if(animations, [&element](auto& entry) {
      if (entry.first != element) {
        return false;
      }
      entry.first.StopAnimation(entry.second);
      return true;
    });
  }

  void stopAnimations() {
    for (auto& [element, animation] : animations) {
      element.StopAnimation(animation);
    }
    animations.clear();
    if (timer != nullptr) {
      timer.Stop();
      timer = nullptr;
      --listStats.animationsRunning;
    }
  }

  ~ListNative() {
    stopAnimations();
    if (rest != nullptr) {
      rest.Stop();
    }
    if (scroller != nullptr) {
      if (wheel != nullptr) {
        scroller.RemoveHandler(mux::UIElement::PointerWheelChangedEvent(), wheel);
      }
      if (pressed != nullptr) {
        scroller.RemoveHandler(mux::UIElement::PointerPressedEvent(), pressed);
      }
      if (released != nullptr) {
        scroller.RemoveHandler(mux::UIElement::PointerReleasedEvent(), released);
        scroller.RemoveHandler(mux::UIElement::PointerCaptureLostEvent(), released);
      }
      if (keys != nullptr) {
        scroller.RemoveHandler(mux::UIElement::KeyDownEvent(), keys);
      }
    }
  }
};

ListNative& listNative(NativeElement& native) {
  return *std::static_pointer_cast<ListNative>(native.extension);
}

/** Whether `node` is `ancestor` or inside it. */
bool within(mux::DependencyObject node, const mux::DependencyObject& ancestor) {
  for (; node != nullptr; node = mux::Media::VisualTreeHelper::GetParent(node)) {
    if (node == ancestor) {
      return true;
    }
  }
  return false;
}

/** Whether the keyboard focus is in `element`. */
bool focusWithin(const mux::UIElement& element) {
  const auto root = element.XamlRoot();
  if (root == nullptr) {
    return false;
  }
  const auto focused = mux::Input::FocusManager::GetFocusedElement(root).try_as<mux::DependencyObject>();
  return focused != nullptr && within(focused, element);
}

/** Whether `source` is in a scroll bar of `scroller`, or is one. */
bool inScrollBar(mux::DependencyObject source, const controls::ScrollViewer& scroller) {
  for (; source != nullptr && source != scroller; source = mux::Media::VisualTreeHelper::GetParent(source)) {
    if (source.try_as<controls::Primitives::ScrollBar>() != nullptr) {
      return true;
    }
  }
  return false;
}

/**
 How close an offset the ScrollViewer reports counts as the one asked for: half a point, or what a 32-bit float holds
 there in content longer than 2^24 points (the ScrollViewer rounds its offsets and extent to it; see kPreciseLength).
 */
double landing(double offset) {
  return std::max(0.5, std::abs(offset) * 1.2e-7);
}

double microsecondsSince(std::chrono::steady_clock::time_point start) {
  return std::chrono::duration<double, std::micro>(std::chrono::steady_clock::now() - start).count();
}

std::shared_ptr<HybridListView> listOf(const std::weak_ptr<WinView>& weak) {
  return std::dynamic_pointer_cast<HybridListView>(weak.lock());
}

} // namespace

// ------------------------------------------------------------------------------------------- Cells
ListCellView::ListCellView() {
  ++cellsCreated;
  ++cellsLive;
  // A row for UI Automation: a list item named after the text in it, with its position in the list.
  winrt::get_self<winrt::NitroWin::implementation::NitroPanel>(_native->panel)->listItem = true;
}

ListCellView::~ListCellView() {
  --cellsLive;
}

void ListCellView::frameChanged() {
  HybridContainerView::frameChanged();
  const double previousWidth = seenWidth;
  const double previousHeight = seenHeight;
  seenWidth = frame().width;
  seenHeight = frame().height;
  if (auto owner = listOf(list)) {
    owner->cellResized(*this, previousWidth, previousHeight);
  }
}

struct HybridListView::Cell {
  std::shared_ptr<ListCellView> view;
  std::string type;
  double id = 0;
  std::optional<std::string> itemId;
  std::optional<size_t> index;
  std::optional<double> version;
  double cross = -1;
  std::optional<double> explicitWidth;
  std::optional<double> explicitHeight;
  bool constrained = false;
  std::optional<double> constraintWidth;
  std::optional<double> constraintHeight;
  /** Where it is placed in the content. */
  double x = 0;
  double y = 0;
  /** Shown (Visible), as last set: read on every sync, so not asked of XAML. */
  bool shown = true;
  /** The window's place along the scroll axis when the cell was last placed in it. */
  double windowBase = 0;
  /** In its pool. */
  bool pooled = false;
  /** Shows its row as it was: to bind again (a new version or the list's width) once the budget allows (bindMissing). */
  bool stale = false;
  /** Its last render threw and it was marked stale to be bound again (once per row it is given: a render that throws every time is not retried). */
  bool retriedAfterError = false;

  mux::FrameworkElement element() const {
    return view->native().element;
  }
};

struct HybridListView::Update {
  bool clear = false;
  std::shared_ptr<list::Snapshot> snapshot;
  bool animated = false;
  std::optional<Renderer> renderer;
  std::optional<Callback<void()>> onApplied;
};

/**
 Marks a sync running (a scroll then must not sync the cells again) until the scope ends, however it ends. The outermost
 one gives the sync its budget of row renders, and asks for another sync once it is over if the budget ran out.
 */
class HybridListView::SyncScope {
public:
  explicit SyncScope(HybridListView& list) : _list(list), _outermost(!list._syncing) {
    _list._syncing = true;
    if (_outermost) {
      _list.armTurn();
      _list._budgetExhausted = false;
    }
  }
  ~SyncScope() {
    release();
  }
  /** Ends the scope early. */
  void release() {
    if (_released) {
      return;
    }
    _released = true;
    if (!_outermost) {
      return;
    }
    _list._syncing = false;
    listStats.mostActive = std::max(listStats.mostActive, _list._active.size());
    if (_list._budgetExhausted) {
      try {
        _list.scheduleFill();
      } catch (...) {
        reportError();
      }
    }
  }
  SyncScope(const SyncScope&) = delete;
  SyncScope& operator=(const SyncScope&) = delete;

private:
  HybridListView& _list;
  bool _outermost;
  bool _released = false;
};

// ------------------------------------------------------------------------------------------- Setup
HybridListView::HybridListView(const QueueMicrotask& queueMicrotask)
    : WinView(Kind::Scroll), _queueMicrotask(queueMicrotask), _extents(std::make_unique<list::Extents>()) {
  auto state = std::make_shared<ListNative>();
  auto scroller = _native->scroller;
  // The rows go into a Canvas as large as the content, at their offsets; the panel of a scroll view stays unused.
  controls::Canvas content;
  markListContent(content);
  content.HorizontalAlignment(mux::HorizontalAlignment::Left);
  content.VerticalAlignment(mux::VerticalAlignment::Top);
  scroller.Content(content);
  controls::Canvas window;
  content.Children().Append(window);
  scroller.ZoomMode(controls::ZoomMode::Disabled);
  // A tab stop, so the keyboard scrolls it once it has focus; hit-testable over empty space for the wheel and touch.
  scroller.IsTabStop(true);
  scroller.Background(mux::Media::SolidColorBrush(winrt::Microsoft::UI::Colors::Transparent()));
  automation::AutomationProperties::SetAutomationControlType(scroller, automation::Peers::AutomationControlType::List);
  state->scroller = scroller;
  state->content = content;
  state->window = window;
  _native->extension = std::move(state);
  updateScrollBars();
  // The list keeps the rows in view in place itself (compensate): the ScrollViewer's anchoring would move the view again
  // when the list places its rows (foldShift, moveWindow).
  scroller.VerticalAnchorRatio(NAN);
  scroller.HorizontalAnchorRatio(NAN);
}

HybridListView::~HybridListView() = default;

void HybridListView::attachHandlers() {
  auto& state = listNative(*_native);
  if (state.viewChanged) {
    return;
  }
  // Weak: a view finalized on another thread keeps its XAML until the UI thread releases it, and must not be revived.
  std::weak_ptr<WinView> weak = sharedView();
  state.viewChanging = state.scroller.ViewChanging(winrt::auto_revoke, [weak](auto&&, controls::ScrollViewerViewChangingEventArgs const& args) {
    if (auto self = listOf(weak)) {
      try {
        const auto viewer = self->native().scroller;
        const bool horizontal = self->horizontal();
        const double final = horizontal ? args.FinalView().HorizontalOffset() : args.FinalView().VerticalOffset();
        const double scrollable = horizontal ? viewer.ScrollableWidth() : viewer.ScrollableHeight();
        self->viewChanging(args.NextView().HorizontalOffset(), args.NextView().VerticalOffset(), final <= 0.5, scrollable > 0 && final >= scrollable - 0.5);
      } catch (...) {
        reportError();
      }
    }
  });
  state.viewChanged = state.scroller.ViewChanged(winrt::auto_revoke, [weak](IInspectable const& sender, controls::ScrollViewerViewChangedEventArgs const& args) {
    if (auto self = listOf(weak)) {
      try {
        const auto viewer = sender.as<controls::ScrollViewer>();
        self->viewChanged(viewer.HorizontalOffset(), viewer.VerticalOffset(), !args.IsIntermediate());
      } catch (...) {
        reportError();
      }
    }
  });
  // Touch and precision touchpad pans, the wheel, scroll keys and the scroll bars are the user's: an anchor gives way.
  state.manipulation = state.scroller.DirectManipulationStarted(winrt::auto_revoke, [weak](auto&&, auto&&) {
    if (auto self = listOf(weak)) {
      try {
        self->_manipulating = true;
        self->userScrolled();
      } catch (...) {
        reportError();
      }
    }
  });
  state.manipulationCompleted = state.scroller.DirectManipulationCompleted(winrt::auto_revoke, [weak](auto&&, auto&&) {
    if (auto self = listOf(weak)) {
      try {
        self->_manipulating = false;
        self->armRestCheck();
      } catch (...) {
        reportError();
      }
    }
  });
  state.wheel = winrt::box_value(mux::Input::PointerEventHandler([weak](IInspectable const& sender, mux::Input::PointerRoutedEventArgs const& args) {
    if (auto self = listOf(weak)) {
      try {
        // A notch up (a positive delta) goes toward the start; a horizontal wheel's positive delta goes right, toward the end.
        const auto properties = args.GetCurrentPoint(sender.as<mux::UIElement>()).Properties();
        const int delta = properties.MouseWheelDelta();
        const bool towardStart = properties.IsHorizontalMouseWheel() ? delta < 0 : delta > 0;
        self->userScrolled(delta == 0 ? ScrollInput::Unknown : towardStart ? ScrollInput::TowardStart : ScrollInput::TowardEnd);
      } catch (...) {
        reportError();
      }
    }
  }));
  state.scroller.AddHandler(mux::UIElement::PointerWheelChangedEvent(), state.wheel, true);
  state.pressed = winrt::box_value(mux::Input::PointerEventHandler([weak](IInspectable const& sender, mux::Input::PointerRoutedEventArgs const& args) {
    auto self = listOf(weak);
    if (self == nullptr) {
      return;
    }
    try {
      const auto viewer = sender.as<controls::ScrollViewer>();
      if (inScrollBar(args.OriginalSource().try_as<mux::DependencyObject>(), viewer)) {
        self->userScrolled();
        // Until it is released: a scroll bar taken to the start goes to the first row (foldAtStart).
        self->_scrollBarHeld = true;
      } else if (!args.Handled()) {
        // A click on the list (not on a control or a tappable row) gives it keyboard focus, as a scroll view does.
        viewer.Focus(mux::FocusState::Pointer);
      }
    } catch (...) {
      reportError();
    }
  }));
  state.scroller.AddHandler(mux::UIElement::PointerPressedEvent(), state.pressed, true);
  state.released = winrt::box_value(mux::Input::PointerEventHandler([weak](IInspectable const&, mux::Input::PointerRoutedEventArgs const&) {
    if (auto self = listOf(weak)) {
      try {
        if (std::exchange(self->_scrollBarHeld, false)) {
          // A thumb held still made no view event: the motion is over once the view stays still.
          self->armRestCheck();
        }
      } catch (...) {
        reportError();
      }
    }
  }));
  state.scroller.AddHandler(mux::UIElement::PointerReleasedEvent(), state.released, true);
  state.scroller.AddHandler(mux::UIElement::PointerCaptureLostEvent(), state.released, true);
  // A programmatic scroll asked before the ScrollViewer was laid out, or clamped to an extent from before the content
  // grew, lands once the extent is there.
  // The extent also decides which touch drags the list takes (followContent), as for a scroll view.
  const auto extentChanged = [weak](mux::DependencyObject const& sender, mux::DependencyProperty const&) {
    try {
      if (const auto viewer = sender.try_as<controls::ScrollViewer>()) {
        followContent(viewer);
      }
      if (auto self = listOf(weak)) {
        self->reapplyPending();
        // A fold the ScrollViewer refused (its extent not there yet) was undone: asked again now that it has one. Not
        // inside a sync or a row render (a layout pass they started, as a synchronous UpdateLayout): the fold syncs the
        // rows and renders some; after the current task, as applyPending does.
        if (!self->_pendingOffset.has_value() && !self->_moving && self->_shift != 0) {
          if (self->_binding != nullptr || self->_syncing) {
            winrt::Microsoft::UI::Dispatching::DispatcherQueue::GetForCurrentThread().TryEnqueue([weak] {
              if (auto self = listOf(weak)) {
                try {
                  if (!self->_pendingOffset.has_value() && !self->_moving && self->_shift != 0 && self->_binding == nullptr && !self->_syncing) {
                    self->settleShift();
                  }
                } catch (...) {
                  reportError();
                }
              }
            });
          } else {
            self->settleShift();
          }
        }
      }
    } catch (...) {
      reportError();
    }
  };
  state.scroller.RegisterPropertyChangedCallback(controls::ScrollViewer::ScrollableHeightProperty(), extentChanged);
  state.scroller.RegisterPropertyChangedCallback(controls::ScrollViewer::ScrollableWidthProperty(), extentChanged);
  state.loaded = state.scroller.Loaded(winrt::auto_revoke, [weak](IInspectable const& sender, auto&&) {
    try {
      // In the tree (again): the scroll views around it may differ.
      followContent(sender.as<controls::ScrollViewer>());
      if (auto self = listOf(weak)) {
        self->scrollerLoaded();
      }
    } catch (...) {
      reportError();
    }
  });
  state.unloaded = state.scroller.Unloaded(winrt::auto_revoke, [weak](auto&&, auto&&) {
    if (auto self = listOf(weak)) {
      try {
        self->scrollerUnloaded();
      } catch (...) {
        reportError();
      }
    }
  });
  state.keyDown = state.scroller.KeyDown(winrt::auto_revoke, [weak](auto&&, mux::Input::KeyRoutedEventArgs const& args) {
    auto self = listOf(weak);
    if (self == nullptr) {
      return;
    }
    using winrt::Windows::System::VirtualKey;
    switch (args.Key()) {
      case VirtualKey::F5:
        try {
          self->refreshRequested();
        } catch (...) {
          reportError();
        }
        args.Handled(true);
        break;
      default:
        break;
    }
  });
  // The scroll keys, which the ScrollViewer handles. Only when it has the focus itself: a key a control in a row took
  // (a caret move) scrolled nothing.
  state.keys = winrt::box_value(mux::Input::KeyEventHandler([weak](IInspectable const& sender, mux::Input::KeyRoutedEventArgs const& args) {
    auto self = listOf(weak);
    if (self == nullptr || args.OriginalSource() != sender) {
      return;
    }
    using winrt::Windows::System::VirtualKey;
    try {
    switch (args.Key()) {
      case VirtualKey::Home:
        // The ScrollViewer can come to rest short of the start when rows on the way measure themselves: the list
        // goes the rest of the way (viewChanged). Only if the view moves: a flag no motion ends would send a later
        // one (a row brought into view, UI Automation) to the start.
        self->userScrolled(ScrollInput::TowardStart);
        self->_headingToStart = self->_offset > 0.5;
        break;
      case VirtualKey::End:
        self->userScrolled(ScrollInput::TowardEnd);
        self->_headingToEnd = self->_offset < self->maxOffset() - 0.5;
        break;
      case VirtualKey::Up:
      case VirtualKey::Left:
      case VirtualKey::PageUp:
        self->userScrolled(ScrollInput::TowardStart);
        break;
      case VirtualKey::Down:
      case VirtualKey::Right:
      case VirtualKey::PageDown:
        // Not Space: the ScrollViewer does not scroll on it.
        self->userScrolled(ScrollInput::TowardEnd);
        break;
      default:
        break;
    }
    } catch (...) {
      reportError();
    }
  }));
  state.scroller.AddHandler(mux::UIElement::KeyDownEvent(), state.keys, true);
}

void HybridListView::updateScrollBars() {
  // Only the scroll axis scrolls; the other is the viewport's, so rows fill it. Hidden keeps the axis scrollable
  // without its indicator. Which axis takes touch drags follows the content, as for a scroll view (followContent): a
  // list with nothing to scroll leaves vertical drags to a scroll view around it, and a vertical list leaves sideways
  // drags to the pan recognizers in and around it unless a scroll view around it scrolls sideways.
  auto scroller = _native->scroller;
  const auto visibility = [](bool shows) { return shows ? controls::ScrollBarVisibility::Auto : controls::ScrollBarVisibility::Hidden; };
  if (_horizontal) {
    scroller.HorizontalScrollBarVisibility(visibility(_showsHorizontal));
    scroller.VerticalScrollBarVisibility(controls::ScrollBarVisibility::Disabled);
  } else {
    scroller.VerticalScrollBarVisibility(visibility(_showsVertical));
    scroller.HorizontalScrollBarVisibility(controls::ScrollBarVisibility::Disabled);
  }
  followContent(scroller);
}

// ------------------------------------------------------------------------------------------- Properties
void HybridListView::setShowsVerticalScrollIndicator(bool shows) {
  _showsVertical = shows;
  updateScrollBars();
}

void HybridListView::setShowsHorizontalScrollIndicator(bool shows) {
  _showsHorizontal = shows;
  updateScrollBars();
}

void HybridListView::setOnScroll(const std::optional<OnScroll>& callback) {
  _onScroll = callback;
}

void HybridListView::setHorizontal(bool horizontal) {
  if (_horizontal != horizontal) {
    _lastRange.reset();
    // The shift was along the other axis: the rows are placed from the new axis' start, at the ScrollViewer's offset
    // along it.
    _shift = 0;
    _foldInFlight.reset();
    _pendingOffset.reset();
    // A motion along the old axis is over, with whatever held it.
    _moving = false;
    _inputAhead = false;
    _manipulating = false;
    _scrollBarHeld = false;
    auto scroller = listNative(*_native).scroller;
    _offset = horizontal ? scroller.HorizontalOffset() : scroller.VerticalOffset();
    _lastSyncOffset = _offset - (horizontal ? _padding.left : _padding.top);
    // The window goes back to the content's origin, along either axis.
    _windowBase = 0;
    auto window = listNative(*_native).window;
    controls::Canvas::SetLeft(window, 0);
    controls::Canvas::SetTop(window, 0);
  }
  _horizontal = horizontal;
  updateScrollBars();
}

void HybridListView::setAnchorItemId(const std::optional<std::string>& id, const std::optional<double>& alignment) {
  _anchorAlignment = alignment.value_or(0);
  _anchorId = id;
  // This runs inside a React commit, where binding rows with `flushSync` is not allowed.
  scheduleApply();
}

void HybridListView::setEstimatedItemSize(const std::optional<double>& size) {
  const double estimate = size.value_or(44);
  if (!std::isfinite(estimate) || estimate <= 0) {
    throw std::invalid_argument("List estimatedItemSize must be a positive, finite number.");
  }
  if (estimate == _estimate) {
    return;
  }
  _estimate = estimate;
  _estimateChanged = true;
  scheduleApply();
}

void HybridListView::setContentPadding(const EdgeInsets& padding) {
  for (const double edge : {padding.top, padding.right, padding.bottom, padding.left}) {
    if (!std::isfinite(edge) || edge < 0) {
      throw std::invalid_argument("List contentPadding edges must be finite and non-negative.");
    }
  }
  if (padding.top == _padding.top && padding.right == _padding.right && padding.bottom == _padding.bottom && padding.left == _padding.left) {
    return;
  }
  _padding = padding;
  _paddingChanged = true;
  scheduleApply();
}

void HybridListView::applySnapshot(const std::vector<ListItemDescriptor>& items, bool animated, const Renderer& renderer,
                                   const Callback<void()>& onApplied) {
  // Before anything changes: an infinite row size would throw inside apply, with the snapshot half taken.
  for (const auto& item : items) {
    for (const auto& size : {item.width, item.height}) {
      if (size.has_value() && (!std::isfinite(*size) || *size < 0)) {
        throw std::invalid_argument("List item width and height must be finite and non-negative.");
      }
    }
  }
  auto update = std::make_unique<Update>();
  update->snapshot = std::make_shared<list::Snapshot>(items);
  update->animated = animated;
  update->renderer = renderer;
  update->onApplied = onApplied;
  _pending = std::move(update);
  scheduleApply();
}

void HybridListView::clearDataSource() {
  // Disconnects the renderer at once: no row binds again.
  _anchorId.reset();
  // A new data source (even one applied in the same tick) reports its length again.
  _lengthReported = false;
  ++_applyGeneration;
  ++_animationGeneration;
  _renderer.reset();
  _onApplied.reset();
  _snapshot.reset();
  _lastRange.reset();
  _pending = std::make_unique<Update>();
  _pending->clear = true;
  scheduleApply();
}

void HybridListView::frameChanged() {
  // Called from the layout pass: an error scheduling the apply is reported here instead of thrown into it.
  try {
    scheduleApply();
  } catch (...) {
    reportError();
  }
}

void HybridListView::scaleChanged() {
  // Cell portals have independent layout trees and may have no XamlRoot while the list is being reattached.
  // Schedule layout for visible cells without asking React to bind a row during a commit.
  const auto update = [scale = displayScale()](const std::shared_ptr<Cell>& cell) {
    cell->view->setDisplayScale(scale);
    if (cell->shown) {
      LayoutRequests::add(*cell->view);
    }
  };
  for (const auto& [index, cell] : _active) {
    update(cell);
  }
  for (const auto& cell : _outgoing) {
    update(cell);
  }
  for (const auto& [type, pool] : _pools) {
    for (const auto& cell : pool) {
      update(cell);
    }
  }
}

// ------------------------------------------------------------------------------------------- Refresh
void HybridListView::setRefreshControl(const Callback<void()>& onRefresh, bool refreshing, double offset, const std::optional<double>& tint) {
  if (_horizontal) {
    return;
  }
  if (!std::isfinite(offset)) {
    throw std::invalid_argument("List refresh indicator offset must be finite.");
  }
  if (tint.has_value() && (!std::isfinite(*tint) || *tint < 0 || *tint > 4294967295.0 || std::floor(*tint) != *tint)) {
    throw std::invalid_argument("Invalid refresh indicator color.");
  }
  _onRefresh = onRefresh;
  _refreshing = refreshing;
  _refreshOffset = offset;
  _refreshTint = tint;
  if (!_refreshConfigured) {
    _refreshConfigured = true;
    // A pull on touch: the RefreshContainer around the ScrollViewer asks for a refresh past its threshold.
    auto& state = listNative(*_native);
    auto surface = _native->surface;
    uint32_t at = 0;
    if (surface.Children().IndexOf(state.scroller, at)) {
      // One RefreshContainer for the list's life, made the first time and put back around the ScrollViewer after that.
      // Each container claims the ScrollViewer's content for its pull (an interaction source on its visual, which one
      // owner holds at a time) and gives it up only when XAML and Composition let it go: a second container around the
      // same ScrollViewer can find it still held and fail with E_INVALIDARG ("PointerEventRouter (Interaction) object
      // already has an owner") from a XAML callback, which ends the app.
      if (state.refresh == nullptr) {
        controls::RefreshContainer container;
        std::weak_ptr<WinView> weak = sharedView();
        state.refreshRequested = container.RefreshRequested(winrt::auto_revoke, [weak](auto&&, controls::RefreshRequestedEventArgs const& args) {
          // The list's own indicator shows the refresh from here on, while JS says it runs. With the refresh control
          // taken away, the container still asks after a pull past its threshold (holdRowsAgainstPull): refreshRequested
          // then calls nothing, and the deferral completes here at once, so WinUI's own visualizer (out of the tree with
          // the container) goes back to idle.
          auto deferral = args.GetDeferral();
          if (auto self = listOf(weak)) {
            try {
              self->refreshRequested();
            } catch (...) {
              reportError();
            }
          }
          deferral.Complete();
        });
        state.refresh = container;
      }
      const auto keep = keepThroughReparent();
      surface.Children().RemoveAt(at);
      // Known issue (PARITY.md, setRefreshControl): WinUI's adapter for this container hands every touch press on the
      // ScrollViewer to its own InteractionTracker (position range 0 to 0). Until the mouse wheel is used the ScrollViewer
      // keeps the touch; after a wheel, touch drags move the list only a few points, for as long as it is in the container.
      state.refresh.Content(state.scroller);
      surface.Children().InsertAt(at, state.refresh);
      restoreAfterReparent(keep);
      holdRowsAgainstPull(false);
    }
  }
  updateRefreshIndicator();
}

void HybridListView::clearRefreshControl() {
  _onRefresh.reset();
  _refreshing = false;
  if (_refreshConfigured) {
    _refreshConfigured = false;
    auto& state = listNative(*_native);
    if (state.refresh != nullptr) {
      // The ScrollViewer leaves the container (kept for a refresh control given back, see setRefreshControl): a
      // RefreshContainer around it keeps touch drags from panning it once the wheel was used.
      auto surface = _native->surface;
      uint32_t at = 0;
      if (surface.Children().IndexOf(state.refresh, at)) {
        const auto keep = keepThroughReparent();
        surface.Children().RemoveAt(at);
        state.refresh.Content(nullptr);
        surface.Children().InsertAt(at, state.scroller);
        restoreAfterReparent(keep);
        holdRowsAgainstPull(true);
      }
    }
  }
  updateRefreshIndicator();
}

void HybridListView::holdRowsAgainstPull(bool hold) {
  // The RefreshContainer adapted the ScrollViewer once, and nothing in WinUI undoes that while the container lives: its
  // adapter keeps a PointerPressed handler on the ScrollViewer (handled events too) that redirects every touch to an
  // InteractionTracker on the ScrollViewer's content presenter, and an expression on the composition Translation of the
  // ScrollViewer's content (this list's `content` Canvas) that follows the tracker past the top, up to the height of
  // the RefreshVisualizer. Setting the container's Content to null leaves both, and a new adapter (WinUI makes one
  // when the visualizer's size changes, or the pull direction) would make a second interaction source on the same
  // presenter: the "already has an owner" failure that ends the app (setRefreshControl). So while the refresh control
  // is away, the cells' `window` Canvas, inside `content`, takes the opposite of that Translation on the compositor:
  // the rows stay where they are through a pull, and through the refresh animations WinUI runs if the pull goes past
  // its threshold (that request calls nothing: refreshRequested). The tracker itself still runs, unseen. It takes the
  // opposite of the ScrollViewer's own overpan past the top too: the ScrollViewer starts panning a touch before the
  // adapter redirects it to the tracker, and keeps the content that much (a whole pixel or a few) past the top until the
  // touch lifts. Past the top only: elsewhere (scrolled, or past the end) the ScrollViewer's Translation is not above 0.
  // What is left is under half a pixel: the compositor draws the content at whole pixels, the opposite as it is.
  // Nothing to start or stop: no composition visual is made for the window (GetElementVisual makes one).
  if (hold == _rowsHeld) {
    return;
  }
  auto& state = listNative(*_native);
  if (state.window == nullptr || state.content == nullptr) {
    return;
  }
  auto window = mux::Hosting::ElementCompositionPreview::GetElementVisual(state.window);
  if (!hold) {
    _rowsHeld = false;
    window.StopAnimation(L"Translation");
    window.Properties().InsertVector3(L"Translation", {0, 0, 0});
    return;
  }
  // The adapter enabled the content's Translation when it adapted the ScrollViewer (laid out in the container). Without
  // it, nothing pulls the content, and an expression on a property that does not exist would not run.
  const auto pull = mux::Hosting::ElementCompositionPreview::GetElementVisual(state.content).Properties();
  winrt::Windows::Foundation::Numerics::float3 translation{};
  if (pull.TryGetVector3(L"Translation", translation) != winrt::Microsoft::UI::Composition::CompositionGetValueStatus::Succeeded) {
    return;
  }
  mux::Hosting::ElementCompositionPreview::SetIsTranslationEnabled(state.window, true);
  auto opposite = window.Compositor().CreateExpressionAnimation(L"-pull.Translation - Vector3(0, Max(scroll.Translation.Y, 0), 0)");
  opposite.SetReferenceParameter(L"pull", pull);
  opposite.SetReferenceParameter(L"scroll", mux::Hosting::ElementCompositionPreview::GetScrollViewerManipulationPropertySet(state.scroller));
  window.StartAnimation(L"Translation", opposite);
  _rowsHeld = true;
}

HybridListView::Reparent HybridListView::keepThroughReparent() const {
  return {_offset, focusWithin(_native->scroller)};
}

void HybridListView::restoreAfterReparent(const Reparent& kept) {
  // The ScrollViewer left the tree and came back in a new parent: the view goes back where it was once it is loaded
  // again (reapplyPending), and the keyboard focus it had comes back to it.
  if (kept.offset > 0.5) {
    _offset = kept.offset;
    _pendingOffset = kept.offset;
    _pendingRetries = 0;
    _pendingToEnd = false;
  }
  _refocus = kept.focused;
  // Out of the tree, the ScrollViewer ends a motion without a final ViewChanged, and a finger or a thumb holding it
  // lets go with no completion or release on the way.
  _moving = false;
  _inputAhead = false;
  _manipulating = false;
  _scrollBarHeld = false;
  ++listStats.reparents;
}

void HybridListView::scrollerUnloaded() {
  // Moved within one turn (a reparent), XAML can raise Unloaded after the new Loaded: the ScrollViewer is in the tree
  // then, and a motion started since keeps its rest check.
  if (_native->scroller.IsLoaded()) {
    trace("unloaded after it was loaded again: nothing stops");
    return;
  }
  // Out of the tree: no rest check runs for a view no one sees, and its motion is over (scrollerLoaded starts over).
  if (const auto& rest = listNative(*_native).rest) {
    rest.Stop();
  }
  _moving = false;
  _inputAhead = false;
  _manipulating = false;
  _scrollBarHeld = false;
}

void HybridListView::scrollerLoaded() {
  // In the tree (again): a motion it had when it left (unmounted, hidden, moved) ended without a final ViewChanged, and
  // what held it then holds nothing now.
  _moving = false;
  _inputAhead = false;
  _manipulating = false;
  _scrollBarHeld = false;
  if (_refocus) {
    _refocus = false;
    _native->scroller.Focus(mux::FocusState::Programmatic);
  }
  reapplyPending();
}

void HybridListView::updateRefreshIndicator() {
  auto& state = listNative(*_native);
  const bool shown = _refreshConfigured && _refreshing;
  if (state.ring == nullptr) {
    if (!shown) {
      return;
    }
    controls::ProgressRing ring;
    ring.Width(32);
    ring.Height(32);
    ring.HorizontalAlignment(mux::HorizontalAlignment::Center);
    ring.VerticalAlignment(mux::VerticalAlignment::Top);
    ring.IsHitTestVisible(false);
    automation::AutomationProperties::SetName(ring, L"Refreshing");
    _native->surface.Children().Append(ring);
    state.ring = ring;
  }
  state.ring.Margin({0, _refreshOffset + 12, 0, 0});
  if (_refreshTint.has_value()) {
    state.ring.Foreground(mux::Media::SolidColorBrush(toColor(*_refreshTint)));
  } else {
    state.ring.ClearValue(controls::Control::ForegroundProperty());
  }
  state.ring.IsActive(shown);
  state.ring.Visibility(shown ? mux::Visibility::Visible : mux::Visibility::Collapsed);
}

void HybridListView::refreshRequested() {
  ++listStats.refreshRequests;
  if (!_refreshConfigured || _refreshing || !_onRefresh.has_value()) {
    return;
  }
  // Copied: the callback may replace or clear the refresh control.
  auto callback = *_onRefresh;
  ++listStats.refreshCalls;
  callback.callSync();
}

// ------------------------------------------------------------------------------------------- Applying
void HybridListView::scheduleApply() {
  if (_applyScheduled) {
    return;
  }
  attachHandlers();
  if (!_apply.has_value()) {
    std::weak_ptr<WinView> weak = sharedView();
    _apply = Callback<void()>::make([weak] {
      if (auto self = listOf(weak)) {
        try {
          self->applyPending();
        } catch (...) {
          reportError();
        }
      }
    });
  }
  _applyScheduled = true;
  try {
    _queueMicrotask.callSync(*_apply);
  } catch (...) {
    _applyScheduled = false;
    throw;
  }
}

void HybridListView::applyPending() {
  // A row render that changes the list's props schedules this while the list is still binding that row. Applying now
  // would rebuild the rows the bind loop is walking.
  if (_binding != nullptr || _syncing) {
    std::weak_ptr<WinView> weak = sharedView();
    winrt::Microsoft::UI::Dispatching::DispatcherQueue::GetForCurrentThread().TryEnqueue([weak] {
      if (auto self = listOf(weak)) {
        try {
          self->applyPending();
        } catch (...) {
          reportError();
        }
      }
    });
    return;
  }
  _applyScheduled = false;
  const bool crossAxisChanged = updateFrame();
  if (_pending != nullptr) {
    auto update = std::move(_pending);
    apply(*update, crossAxisChanged);
  } else {
    updateContentLayout(crossAxisChanged);
  }
}

bool HybridListView::updateFrame() {
  const auto& bounds = frame();
  const double available = _horizontal ? bounds.height - _padding.top - _padding.bottom : bounds.width - _padding.left - _padding.right;
  const double cross = std::max(0.0, available);
  const bool crossAxisChanged = std::abs(_crossAxis - cross) > 0.001;
  _crossAxis = cross;
  if (bounds.width != _viewportWidth || bounds.height != _viewportHeight) {
    _viewportWidth = bounds.width;
    _viewportHeight = bounds.height;
    _lastRange.reset();
  }
  const bool paddingChanged = _paddingChanged;
  _paddingChanged = false;
  if (crossAxisChanged || paddingChanged) {
    _lastRange.reset();
  }
  if (_estimateChanged) {
    _estimateChanged = false;
    if (_snapshot != nullptr) {
      _lastRange.reset();
      *_extents = makeExtents();
    }
  }
  updateContentSize();
  return crossAxisChanged || paddingChanged;
}

bool HybridListView::rowsKept(const list::Snapshot& previous, const list::Snapshot& target, size_t last) const {
  if (target.count() <= last) {
    return false;
  }
  for (size_t index = 0; index <= last; ++index) {
    if (previous.id(index) != target.id(index) || previous.version(index) != target.version(index) || previous.width(index) != target.width(index) ||
        previous.height(index) != target.height(index) || previous.type(index) != target.type(index)) {
      return false;
    }
  }
  return true;
}

void HybridListView::apply(Update& update, bool crossAxisChanged) {
  const int generation = ++_applyGeneration;
  cancelOutgoing();
  if (update.clear) {
    _snapshot.reset();
    _renderer.reset();
    _onApplied.reset();
    _anchorId.reset();
    _lastRange.reset();
    _measured.clear();
    *_extents = list::Extents();
    _shift = 0;
    _foldInFlight.reset();
    _moving = false;
    _inputAhead = false;
    // Once per data source: self-sizing rows around the limit would report it again at every crossing.
    _lengthReported = false;
    disposeCells();
    updateContentSize();
    scrollProgrammatically(0);
    return;
  }

  const auto previous = _snapshot;
  // During a motion (a wheel notch, a fling, a pan), a snapshot that keeps every row down to the first one in view as it
  // was (same id, version and size) keeps the shift too: folding it here would be a programmatic scroll, which cuts the
  // motion short. It folds when the view rests, or reaches the start, as without a snapshot.
  bool keepShift = false;
  if (_shift != 0 && _moving && !crossAxisChanged && !_anchorId.has_value() && previous != nullptr && update.snapshot != nullptr) {
    if (const auto shown = visibleRange(_offset)) {
      keepShift = shown->first < previous->count() && rowsKept(*previous, *update.snapshot, shown->first);
    }
  }
  if (traceSink && _shift != 0) {
    trace("snapshot: %s the shift %.1f at offset %.1f (%s)", keepShift ? "keeps" : "folds", _shift, _offset,
          keepShift              ? "moving, rows down to the view kept"
          : !_moving             ? "not moving"
          : crossAxisChanged     ? "width changed"
          : _anchorId.has_value() ? "anchored"
                                 : "rows down to the view changed");
  }
  // Held here: a row render may clear the data source (it unmounts the list, or gives it another one), which resets
  // `_snapshot` at once (clearDataSource).
  const auto snapshot = update.snapshot;
  const auto& target = *snapshot;
  _snapshot = snapshot;
  _renderer = update.renderer;
  _onApplied = update.onApplied;
  _lastRange.reset();
  const bool animate = update.animated && HybridAnimator::animationsEnabled() && previous != nullptr;
  const bool countChanged = previous == nullptr || previous->count() != target.count();

  // The cells shown now, by row id, with where they are.
  std::unordered_map<std::string, std::shared_ptr<Cell>> oldCells;
  std::unordered_map<std::string, std::pair<double, double>> oldPlaces;
  for (auto& [index, cell] : _active) {
    // A second cell with an id (JS keeps ids unique) goes back to its pool rather than stay on screen unowned.
    if (cell->itemId.has_value() && oldCells.count(*cell->itemId) == 0) {
      oldPlaces[*cell->itemId] = {cell->x, cell->y};
      oldCells[*cell->itemId] = cell;
    } else {
      recycle(cell);
    }
  }
  // Until the rows are bound and placed, a scroll (the anchor or clamp below) must not sync the cells.
  SyncScope syncing(*this);
  _active.clear();
  // The new rows are placed from the content's own start: the shift goes, and the view stays on the same offset in the
  // content without it (a shorter list clamps it below). With it, the range would be computed past the new end and rows
  // placed at coordinates no scroll reaches until a fold.
  // Where the view was in the content: the rows that keep their place on screen do not slide, whatever moved the view
  // below (a folded shift, the anchor, a clamp, a fold at the start).
  const double offsetBefore = _offset;
  const double shift = keepShift ? 0.0 : std::exchange(_shift, 0.0);
  listStats.shiftsKept += keepShift ? 1 : 0;
  if (shift != 0) {
    ++listStats.shiftsFolded;
    _offset -= shift;
    _lastSyncOffset = _offset - leadingPadding();
  }
  *_extents = makeExtents();
  updateContentSize();
  if (_anchorId.has_value()) {
    scrollToAnchorOnly();
  } else if (shift != 0) {
    // Where the view is in the content now; the ScrollViewer still has the offset with the shift. That scroll is a fold
    // like foldShift's: if the user's motion drops it, resolveFold puts the shift back (with one already on its way, the
    // two add up, from where the first started).
    const double from = _offset + shift;
    // Copied: scrollProgrammatically forgets a fold on its way, which this one adds onto.
    const auto before = _foldInFlight;
    const bool taken = scrollProgrammatically(_offset);
    trace("snapshot fold: scroll %.1f -> %.1f, %s", from, _offset, !taken ? "refused" : _pendingOffset.has_value() ? "on its way" : "there");
    // Refused, the scroll stays pending (reapplyPending asks again): a motion may still drop it, so the fold is known
    // as well.
    if (_pendingOffset.has_value()) {
      foldOnItsWay(before, from, shift);
    } else {
      _foldInFlight.reset();
    }
  } else {
    clampOffset();
  }
  const auto range = desiredRange();

  // Kept, outgoing (deleted) or recycled.
  std::vector<std::shared_ptr<Cell>> outgoing;
  std::unordered_map<size_t, std::shared_ptr<Cell>> kept;
  for (auto& [id, cell] : oldCells) {
    if (const auto index = target.indexOf(id, cell->index)) {
      if (range.has_value() && *index >= range->first && *index <= range->second && cell->type == target.type(*index) &&
          !target.collapsed(*index, _horizontal)) {
        kept[*index] = cell;
      } else {
        recycle(cell);
      }
    } else if (animate) {
      outgoing.push_back(cell);
    } else {
      recycle(cell);
    }
  }
  // The data source was cleared during a row render: every cell goes back to its pool for the clear to dispose, and
  // nothing reads this snapshot again.
  const auto cleared = [&] {
    if (_snapshot == snapshot) {
      return false;
    }
    for (auto& [index, cell] : _active) {
      recycle(cell);
    }
    _active.clear();
    for (auto& [id, cell] : oldCells) {
      recycle(cell);
    }
    for (const auto& cell : outgoing) {
      recycle(cell);
    }
    return true;
  };

  std::vector<std::shared_ptr<Cell>> inserted;
  bool extentChanged = false;
  if (range.has_value()) {
    // The rows in view first, then the ones around them nearest first, as bindMissing: with the budget or the cells short,
    // the rows on screen have theirs. Walked, not listed: a range can span a long run of collapsed rows.
    auto visible = visibleRange(_offset);
    if (!visible.has_value() || visible->second < range->first || visible->first > range->second) {
      visible = Range{range->first, range->first};
    }
    // False once the data source was cleared during a row render.
    const auto place = [&](size_t index) {
      if (target.collapsed(index, _horizontal)) {
        return true;
      }
      const bool isNew = animate && !previous->indexOf(target.id(index), index).has_value();
      if (const auto found = kept.find(index); found != kept.end()) {
        const auto& cell = found->second;
        const bool rebind = crossAxisChanged || cell->version != target.version(index) || cell->index != index || cell->cross != _crossAxis ||
                            cell->explicitWidth != target.width(index) || cell->explicitHeight != target.height(index);
        _active[index] = cell;
        if (!rebind) {
          if (countChanged) {
            // Its position is the same; the number of rows UI Automation reads with it is not.
            automation::AutomationProperties::SetSizeOfSet(cell->element(), static_cast<int32_t>(target.count()));
          }
          return true;
        }
        if (_bindBudget <= 0) {
          // Bound on the next turn (scheduleFill); until then it shows its row as it was, and keeps the keyboard focus
          // if it has it (a field the user is typing in).
          _budgetExhausted = true;
          cell->stale = true;
          return true;
        }
        if (std::abs(bind(*cell, index, snapshot)) > 0.25) {
          extentChanged = true;
        }
      } else {
        if (_bindBudget <= 0) {
          _budgetExhausted = true;
          return true;
        }
        if (_active.size() >= kMaxActiveCells) {
          return true;
        }
        auto cell = dequeue(target.type(index));
        _active[index] = cell;
        if (std::abs(bind(*cell, index, snapshot)) > 0.25) {
          extentChanged = true;
        }
        if (isNew) {
          inserted.push_back(cell);
        }
      }
      return !cleared();
    };
    const size_t first = std::max(range->first, visible->first);
    const size_t last = std::min(range->second, visible->second);
    for (size_t index = first; index <= last; ++index) {
      if (!place(index)) {
        return;
      }
    }
    for (size_t below = last + 1, above = first; below <= range->second || above > range->first;) {
      if (above > range->first && !place(--above)) {
        return;
      }
      if (below <= range->second && !place(below++)) {
        return;
      }
    }
  }
  updateContentSize();

  // Aligned again once binding measured the rows.
  bool clamped = false;
  if (_anchorId.has_value()) {
    scrollToAnchorOnly();
  } else {
    clamped = clampOffset();
  }
  if (bindUntilViewportFilled(snapshot)) {
    extentChanged = true;
  }
  if (cleared()) {
    return;
  }
  // The anchor and clamp scrolls may have moved the range off some of the rows bound above.
  recycleOutside(desiredRange());
  std::erase_if(inserted, [this](const auto& cell) {
    return !cell->index.has_value() || _active.count(*cell->index) == 0 || _active[*cell->index] != cell;
  });

  // Final places; moved rows start where they were.
  auto& state = listNative(*_native);
  state.stopAnimations();
  if (!_active.empty()) {
    moveWindow(rowStart(_active.begin()->first));
  }
  for (auto& [index, cell] : _active) {
    placeCell(*cell, index, rowStart(index), target);
  }
  const bool exhausted = _budgetExhausted;
  syncing.release();
  if (!_anchorId.has_value() && !extentChanged && !clamped && !exhausted) {
    const auto finalRange = desiredRange();
    _lastRange = finalRange == range ? finalRange : std::nullopt;
    _lastRangeActive = _active.size();
  } else {
    _lastRange.reset();
  }
  // Measured extents of deleted rows go once the map has grown noticeably.
  if (_measured.size() > std::max<size_t>(256, target.count())) {
    std::erase_if(_measured, [&target](const auto& entry) { return !target.indexOf(entry.first).has_value(); });
  }

  // Rows above the view that the new snapshot sized differently moved the content's start (compensate): with the view
  // at the start, no gap shows above the first row, whether or not anything scrolls next.
  if (!_anchorId.has_value()) {
    foldAtStartNow();
  }

  // Moved rows slide from where they were on screen, in the content as it is now: a folded shift moved the rows and the
  // view together, and that is no move (a slide by it would throw every row by the shift and back). Deleted rows fade
  // where they were on screen: they move with the view, not with a fold at the start that moves only the rows (so they
  // are handed to _outgoing after it, which moveStart moves).
  const double viewMoved = _offset - offsetBefore;
  std::vector<std::pair<std::shared_ptr<Cell>, std::pair<double, double>>> moved;
  if (animate) {
    for (auto& [index, cell] : _active) {
      if (const auto old = oldPlaces.find(target.id(index)); old != oldPlaces.end()) {
        auto from = old->second;
        (_horizontal ? from.first : from.second) += viewMoved;
        if (std::abs(from.first - cell->x) > 0.01 || std::abs(from.second - cell->y) > 0.01) {
          moved.push_back({cell, from});
        }
      }
    }
  }
  if (animate && (!outgoing.empty() || !inserted.empty() || !moved.empty())) {
    _outgoing = std::move(outgoing);
    // Where they were on screen, in the window Canvas as it is now: moveWindow above may have moved it, and it places
    // only the rows fading already.
    for (const auto& cell : _outgoing) {
      auto& main = _horizontal ? cell->x : cell->y;
      main += viewMoved;
      _horizontal ? controls::Canvas::SetLeft(cell->element(), main - _windowBase) : controls::Canvas::SetTop(cell->element(), main - _windowBase);
      cell->windowBase = _windowBase;
    }
    const int animationGeneration = ++_animationGeneration;
    const auto compositor = mux::Media::CompositionTarget::GetCompositorForCurrentThread();
    const auto ease = compositor.CreateCubicBezierEasingFunction({0.42f, 0.0f}, {0.58f, 1.0f});
    const auto duration = winrt::Windows::Foundation::TimeSpan(static_cast<int64_t>(kAnimationSeconds * 10'000'000));
    const auto fade = [&](const mux::UIElement& element, float from, float to) {
      element.Opacity(to);
      auto animation = compositor.CreateScalarKeyFrameAnimation();
      animation.InsertKeyFrame(0, from);
      animation.InsertKeyFrame(1, to, ease);
      animation.Duration(duration);
      animation.Target(L"Opacity");
      element.StartAnimation(animation);
      state.animations.push_back({element, animation});
    };
    for (const auto& cell : _outgoing) {
      fade(cell->element(), 1, 0);
    }
    for (const auto& cell : inserted) {
      fade(cell->element(), 0, 1);
    }
    for (const auto& [cell, from] : moved) {
      const auto element = cell->element();
      auto slide = compositor.CreateVector3KeyFrameAnimation();
      slide.InsertKeyFrame(0, {static_cast<float>(from.first - cell->x), static_cast<float>(from.second - cell->y), 0});
      slide.InsertKeyFrame(1, {0, 0, 0}, ease);
      slide.Duration(duration);
      slide.Target(L"Translation");
      element.StartAnimation(slide);
      state.animations.push_back({element, slide});
    }
    ++listStats.animations;
    ++listStats.animationsRunning;
    state.timer = winrt::Microsoft::UI::Dispatching::DispatcherQueue::GetForCurrentThread().CreateTimer();
    state.timer.Interval(std::chrono::milliseconds(static_cast<int64_t>(kAnimationSeconds * 1000)));
    state.timer.IsRepeating(false);
    std::weak_ptr<WinView> weak = sharedView();
    state.timer.Tick([weak, animationGeneration, generation](auto&&, auto&&) {
      if (auto self = listOf(weak)) {
        try {
          if (self->_animationGeneration == animationGeneration) {
            self->finishAnimations(generation);
          }
        } catch (...) {
          reportError();
        }
      }
    });
    state.timer.Start();
  } else {
    snapshotApplied(generation);
  }
}

void HybridListView::finishAnimations(int generation) {
  listNative(*_native).stopAnimations();
  auto outgoing = std::move(_outgoing);
  _outgoing.clear();
  for (const auto& cell : outgoing) {
    recycle(cell);
  }
  snapshotApplied(generation);
}

void HybridListView::cancelOutgoing() {
  listNative(*_native).stopAnimations();
  if (_outgoing.empty()) {
    return;
  }
  ++_animationGeneration;
  auto outgoing = std::move(_outgoing);
  _outgoing.clear();
  for (const auto& cell : outgoing) {
    recycle(cell);
  }
}

void HybridListView::snapshotApplied(int generation) {
  if (generation != _applyGeneration) {
    return;
  }
  auto completion = std::move(_onApplied);
  _onApplied.reset();
  if (completion.has_value()) {
    ++listStats.appliedCalls;
    try {
      completion->callSync();
    } catch (...) {
      reportError();
    }
  }
}

void HybridListView::updateContentLayout(bool crossAxisChanged) {
  if (_snapshot == nullptr) {
    updateContentSize();
    return;
  }
  if (crossAxisChanged) {
    _lastRange.reset();
    const auto snapshot = _snapshot;
    {
      SyncScope syncing(*this);
      // Copied: a row render may clear the data source, which disposes the cells (and the map) on the next apply. The
      // rows in view first; those past the turn's budget keep their content until the next turns bind them (bindMissing).
      std::vector<std::pair<size_t, std::shared_ptr<Cell>>> cells(_active.begin(), _active.end());
      if (const auto visible = visibleRange(_offset)) {
        std::stable_partition(cells.begin(), cells.end(), [&visible](const auto& entry) { return entry.first >= visible->first && entry.first <= visible->second; });
      }
      for (auto& [index, cell] : cells) {
        if (index >= snapshot->count()) {
          continue;
        }
        if (_bindBudget <= 0) {
          cell->stale = true;
          _budgetExhausted = true;
          continue;
        }
        bind(*cell, index, snapshot);
        if (_snapshot != snapshot) {
          return;
        }
      }
    }
    updateContentSize();
  }
  if (_anchorId.has_value()) {
    alignToAnchor(true);
  } else {
    clampOffset();
    syncVisibleCells();
    // Rows bound again for the new width moved the content's start (compensate): no gap at the start.
    foldAtStartNow();
  }
}

void HybridListView::cellResized(ListCellView& view, double previousWidth, double previousHeight) {
  if (_binding != nullptr && _binding->view.get() == &view) {
    return;
  }
  const auto& size = view.frame();
  if (std::abs(_horizontal ? size.width - previousWidth : size.height - previousHeight) <= 0.25 || _snapshot == nullptr) {
    return;
  }
  const auto found = std::find_if(_active.begin(), _active.end(), [&view](const auto& entry) { return entry.second->view.get() == &view; });
  if (found == _active.end() || found->first >= _snapshot->count()) {
    return;
  }
  const size_t index = found->first;
  if (_snapshot->explicitMainExtent(index, _horizontal).has_value()) {
    return;
  }
  const double extent = std::max(0.0, _horizontal ? size.width : size.height);
  if (std::abs(extent - _extents->extent(index)) <= 0.25) {
    return;
  }
  trace("row %zu resized %.1f -> %.1f%s", index, _extents->extent(index), extent, LayoutRequests::isRunning() ? " in a layout pass" : "");
  _measured[_snapshot->id(index)] = extent;
  compensate(index, extent - _extents->extent(index));
  _extents->set(index, extent);
  _lastRange.reset();
  std::weak_ptr<WinView> weak = sharedView();
  if (LayoutRequests::isRunning() && !_rowsMoveInPass) {
    // A native view resized the row outside a React update, such as an input the user typed into. The rows after it move
    // in the layout pass that draws the row's new content, once the pass has laid its trees out.
    _rowsMoveInPass = true;
    LayoutRequests::afterPass([weak] {
      if (auto self = listOf(weak)) {
        self->_rowsMoveInPass = false;
        self->moveRowsInLayoutRequest();
      }
    });
  }
  if (_sizeRepositionScheduled) {
    return;
  }
  _sizeRepositionScheduled = true;
  winrt::Microsoft::UI::Dispatching::DispatcherQueue::GetForCurrentThread().TryEnqueue([weak] {
    auto self = listOf(weak);
    if (self == nullptr) {
      return;
    }
    try {
      self->_sizeRepositionScheduled = false;
      self->updateContentSize();
      if (self->_anchorId.has_value()) {
        self->alignToAnchor(false);
      } else if (!self->foldAtStartNow()) {
        // (A row partly above the view that measured shorter can leave a gap above the first row: folded.)
        self->syncVisibleCells();
      }
    } catch (...) {
      reportError();
    }
  });
}

void HybridListView::moveRowsInLayoutRequest() {
  if (_snapshot == nullptr || _snapshot->empty() || _syncing) {
    return;
  }
  // No JS here, so no row is rendered: the pass may run inside a React commit (XAML lays out synchronously when code asks
  // it to, such as a stack's transition does, or a TextBox whose line count changes), where rendering a row is refused.
  // The content keeps its size too: a new size would raise, in this same layout, the ScrollViewer's extent change and,
  // where the view is clamped to a shorter content, its view change, and both sync the rows (rendering the ones that
  // come into view) and call onScroll. The queued reposition that cellResized scheduled sizes the content, renders the
  // rows that came into view and recycles the ones that left it.
  trace("rows moved in a layout pass");
  for (auto& [index, cell] : _active) {
    if (index < _snapshot->count()) {
      placeCell(*cell, index, rowStart(index), *_snapshot);
    }
  }
  ++listStats.rowsMovedInLayoutRequests;
}

// ------------------------------------------------------------------------------------------- Scrolling
void HybridListView::viewChanging(double x, double y, bool towardStart, bool towardEnd) {
  trace("changing to %.1f%s", _horizontal ? x : y, _pendingOffset.has_value() ? " (a scroll pending)" : "");
  _moving = true;
  ++_viewEvents;
  // The view moves: the rest checks start counting again (restCheck counts them in a row).
  _quietChecks = 0;
  armRestCheck();
  if (_pendingOffset.has_value()) {
    return;
  }
  // The user's input shows its first frame (a programmatic scroll's frames, above, are not its).
  _inputAhead = false;
  const double main = _horizontal ? x : y;
  releaseAnchorIfMoved(main, false);
  resolveFold(main);
  // Kept for the whole motion: rows on the way that measure themselves move the end it heads for.
  _headingToEnd = (_headingToEnd || towardEnd) && !towardStart;
  // Also kept: rows measured on the way to the start move it (the ScrollViewer can come to rest short of it). Only
  // for Home (the key handler) and a scroll bar taken to the start: a wheel or a pan that reaches the start stays on
  // the rows it shows (foldAtStart).
  _headingToStart = (_headingToStart || (towardStart && _scrollBarHeld)) && !towardEnd;
  // The offset of the coming frame: the rows are there when it renders. The ScrollViewer moves the view: no
  // programmatic scroll may cut that short (none lands from here while it animates anyway); at the content's start with
  // a shift the rows move instead (foldAtStart).
  _offset = main;
  if (foldAtStart(false)) {
    return;
  }
  syncVisibleCells(false);
  // The rows this sync bound may have measured shorter above the view's top (a jump frame: Page Up, a thumb drag, a
  // fling), moving the start below it: the first row is held at the top in this same frame.
  foldAtStart(false);
}

void HybridListView::viewChanged(double x, double y, bool final) {
  const double main = _horizontal ? x : y;
  trace("changed to %.1f%s, pending %.1f", main, final ? ", final" : "", _pendingOffset.value_or(NAN));
  ++_viewEvents;
  // A final event from a motion before the user's latest input (a notch sent before the last one's motion ended, its
  // first frame not shown yet) does not end that input's motion: it goes on, and nothing folds until it is over.
  const bool inputAhead = final && _inputAhead;
  if (inputAhead) {
    trace("final, an input ahead: the motion goes on");
    armRestCheck();
  } else if (final) {
    _moving = false;
    _quietChecks = 0;
  } else {
    _quietChecks = 0;
    armRestCheck();
  }
  if (_pendingOffset.has_value()) {
    if (final) {
      const bool landed = std::abs(main - *_pendingOffset) <= landing(*_pendingOffset);
      if (landed && _pendingToEnd && !inputAhead && !_anchorId.has_value() && maxOffset() - main > 0.5 && _pendingRetries < kPendingRetries) {
        // Landed at the end it was asked for, and rows bound on the way (the last ones, measured for the first time)
        // moved the end since: on to the end the content has now. Not with the user's input ahead (its motion is about
        // to start; a scroll now would cut it short). A fold's scroll that was on its way landed with it: there is none
        // to undo now.
        ++_pendingRetries;
        _foldInFlight.reset();
        const double target = maxOffset();
        trace("landed at %.1f, the end moved on to %.1f: on there", main, target);
        _pendingOffset = target;
        _offset = target;
        auto scroller = _native->scroller;
        _horizontal ? scroller.ChangeView(target, nullptr, nullptr, true) : scroller.ChangeView(nullptr, target, nullptr, true);
        syncVisibleCells();
      } else if (landed) {
        _pendingOffset.reset();
        _foldInFlight.reset();
        // Where the ScrollViewer is: past 2^24 points the landing tolerance is more than a point.
        if (std::abs(main - _offset) > 0.01) {
          _offset = main;
          syncVisibleCells();
        }
        if (!inputAhead) {
          settleShift();
        }
        // scrollTo(0) landed (and folded at the start if rows measured on the way): the next scroll that no input starts
        // (a row brought into view, UI Automation) does not go to the start.
        _headingToStart = false;
      } else if (_pendingRetries < kPendingRetries && *_pendingOffset <= maxOffset() + landing(*_pendingOffset)) {
        // Clamped to an extent from before the content grew: ask again.
        ++_pendingRetries;
        const double target = *_pendingOffset;
        auto scroller = _native->scroller;
        _horizontal ? scroller.ChangeView(target, nullptr, nullptr, true) : scroller.ChangeView(nullptr, target, nullptr, true);
      } else {
        _pendingOffset.reset();
        resolveFold(main);
        _offset = main;
        // A final from before the user's input (its first frame not shown yet): no scroll of its own before that motion.
        if (!foldAtStart(!inputAhead)) {
          syncVisibleCells();
        }
      }
    }
  } else {
    releaseAnchorIfMoved(main, final);
    resolveFold(main);
    _offset = main;
    // In a motion (an intermediate ViewChanged) only a gap folds, by moving the rows: a scroll of its own would cut the
    // motion short or be dropped by it.
    if (foldAtStartNow()) {
      return;
    }
    syncVisibleCells();
    // The ScrollViewer went to the end (End, a fling, a scroll bar drag to the bottom); the rows measured on the way
    // moved it, by more than a viewport too (End from the top binds rows all the way). The view goes to the end the
    // content has now.
    // Not at a final from before the user's input (Home or End, its first frame not shown yet): the key's own motion
    // has not started, and its own final event goes there.
    if (final && _headingToEnd && !inputAhead) {
      _headingToEnd = false;
      if (!_anchorId.has_value() && std::abs(_offset - maxOffset()) > 0.5) {
        scrollProgrammatically(maxOffset(), true);
        syncVisibleCells();
      }
    }
    if (final && _headingToStart && !inputAhead) {
      _headingToStart = false;
      if (!_anchorId.has_value() && _offset > 0.5) {
        foldShift(false, "Home or a scroll bar reached the start");
        scrollProgrammatically(0);
        syncVisibleCells();
      }
    }
    if (final && !inputAhead) {
      settleShift();
    }
  }
  if (x == _reportedX && y == _reportedY) {
    return;
  }
  _reportedX = x;
  _reportedY = y;
  if (!_onScroll.has_value()) {
    return;
  }
  // Copied: the callback may replace or remove itself.
  auto callback = *_onScroll;
  callback.callSync(ScrollEvent(Point(x, y)));
}

void HybridListView::userScrolled(ScrollInput input) {
  trace("user scrolled%s%s%s", input == ScrollInput::TowardStart ? " toward the start" : input == ScrollInput::TowardEnd ? " toward the end" : "",
        _pendingOffset.has_value() ? ", a scroll pending" : "", _foldInFlight.has_value() ? ", a fold on its way" : "");
  giveWayToUser();
  _scrollBarHeld = false;
  // For the rest check's fold at the wall, which goes with input toward the start only (restCheck).
  _lastInput = input;
  _inputSinceRestCheck = true;
  // The motion this input starts: its first frame may come several frames later on a slow machine, and a programmatic
  // scroll asked before it (a snapshot's fold) leaves the ScrollViewer's offset and what it shows apart, by up to a
  // third of a wheel notch. Over at its final ViewChanged (not one from a motion before it: _inputAhead), or once the
  // view stays still (restCheck): a wheel at the wall moves nothing.
  _moving = true;
  _inputAhead = true;
  // The rest check times how long the view has been still, and input is no view event: input coming faster than its
  // interval (a wheel held at the wall, where it moves nothing) does not put it off, so a fold's scroll the input
  // dropped is resolved, and the wall folds (restCheck), while the input goes on. The count starts over from this
  // input all the same, and the check already on its way (due before a whole interval has passed) does not count: a
  // motion is over kQuietChecks whole intervals after its last input at the earliest.
  const auto& rest = listNative(*_native).rest;
  if (rest != nullptr && rest.IsRunning()) {
    _quietChecks = -1;
    return;
  }
  _quietChecks = 0;
  armRestCheck();
}

void HybridListView::giveWayToUser() {
  _anchorId.reset();
  // A fold's scroll that has not landed stays known (resolveFold): the user's motion may start from before it.
  _pendingOffset.reset();
  _headingToEnd = false;
  _headingToStart = false;
}

void HybridListView::armRestCheck() {
  auto& state = listNative(*_native);
  if (state.rest == nullptr) {
    auto timer = winrt::Microsoft::UI::Dispatching::DispatcherQueue::GetForCurrentThread().CreateTimer();
    timer.Interval(std::chrono::milliseconds(kRestCheckMs));
    timer.IsRepeating(false);
    std::weak_ptr<WinView> weak = sharedView();
    timer.Tick([weak](auto&&, auto&&) {
      if (auto self = listOf(weak)) {
        try {
          self->restCheck();
        } catch (...) {
          reportError();
        }
      }
    });
    state.rest = timer;
  }
  _restEvents = _viewEvents;
  // From now: the check runs once the view has been still for the whole interval.
  state.rest.Stop();
  state.rest.Start();
}

void HybridListView::restCheck() {
  const bool inputSince = std::exchange(_inputSinceRestCheck, false);
  if (_viewEvents != _restEvents) {
    // A view event since (a final ViewChanged, which did not arm it again): it resolved the fold and ended the motion.
    // An input since then (which found this check on its way and left it) started another, timed from here.
    if (_moving) {
      _quietChecks = std::max(_quietChecks, 0);
      armRestCheck();
    }
    return;
  }
  const auto& scroller = _native->scroller;
  const double main = _horizontal ? scroller.HorizontalOffset() : scroller.VerticalOffset();
  if (_foldInFlight.has_value() && !_pendingOffset.has_value()) {
    // The user's input brought no view event (a wheel up at offset 0, after a fold at the wall): the ScrollViewer is
    // where the fold left it or where the dropped scroll left it.
    resolveFold(main);
    _offset = main;
    syncVisibleCells();
  }
  if (!_moving) {
    return;
  }
  ++listStats.restChecksInMotion;
  ++_restChecksInMotion;
  if (!_manipulating && !_scrollBarHeld && !_pendingOffset.has_value() && _shift < 0 && _offset <= 0.5 && main <= 0.5) {
    // At the wall with rows above it, still for a whole interval: the input (a wheel up, Page Up) moves nothing there,
    // and more of it would keep the motion on. The fold that brings those rows in runs now, not once the input stops.
    // Not when the last input goes elsewhere (a wheel down) and came since the last check or has shown no frame yet: its
    // motion is about to start from the wall, and the fold's scroll would land on it (the notch lost, the view sent back).
    const bool elsewhere = (inputSince && _lastInput != ScrollInput::TowardStart) || (_inputAhead && _lastInput == ScrollInput::TowardEnd);
    if (elsewhere) {
      trace("still at the wall, the last input not toward the start: no fold");
    } else {
      trace("still at the wall");
      foldAtStart(true);
    }
  }
  if (_manipulating || _scrollBarHeld || ++_quietChecks < kQuietChecks) {
    // A finger or a thumb holding the view still, or not still for long enough yet.
    if (_manipulating || _scrollBarHeld) {
      _quietChecks = 0;
    }
    trace("rest check: %d in a row", _quietChecks);
    armRestCheck();
    return;
  }
  endMotion();
}

void HybridListView::endMotion() {
  trace("motion over without a final view event");
  ++listStats.motionsEndedAtRest;
  _moving = false;
  _inputAhead = false;
  _quietChecks = 0;
  // Home or End whose motion brought no event (nothing moved): no later scroll the list did not ask for (a row brought
  // into view, UI Automation) goes on to the start or the end.
  _headingToEnd = false;
  _headingToStart = false;
  // As at a final ViewChanged.
  settleShift();
}

void HybridListView::releaseAnchorIfMoved(double offset, bool final) {
  // Anchored, the list moves the view itself (scrollProgrammatically, which waits for its offset to land). A move it
  // did not ask for is the user's: a scroll key the ScrollViewer handled, UI Automation's Scroll pattern, a row brought
  // into view as the focus moved into it. Not a clamp: the ScrollViewer keeps the view in a content that shrank.
  if (_anchorId.has_value() && std::abs(offset - _offset) > 0.5 && _offset <= maxOffset() + 0.5) {
    trace("anchor released: the view moved to %.1f%s", offset, final ? " (final)" : "");
    giveWayToUser();
    // The move is this view event's own: no input ahead of it. At a final event the motion is over already.
    if (!final) {
      _moving = true;
    }
  }
}

void HybridListView::reapplyPending() {
  if (!_pendingOffset.has_value()) {
    return;
  }
  auto scroller = _native->scroller;
  const double current = _horizontal ? scroller.HorizontalOffset() : scroller.VerticalOffset();
  const double scrollable = _horizontal ? scroller.ScrollableWidth() : scroller.ScrollableHeight();
  if (std::abs(current - *_pendingOffset) <= landing(*_pendingOffset) || *_pendingOffset > scrollable + landing(scrollable)) {
    return;
  }
  const double target = *_pendingOffset;
  _horizontal ? scroller.ChangeView(target, nullptr, nullptr, true) : scroller.ChangeView(nullptr, target, nullptr, true);
}

bool HybridListView::scrollProgrammatically(double offset, bool toEnd) {
  const double clamped = std::clamp(offset, 0.0, maxOffset());
  auto scroller = _native->scroller;
  const double current = _horizontal ? scroller.HorizontalOffset() : scroller.VerticalOffset();
  // Another place for the view: a fold's scroll that has not landed no longer matters.
  _foldInFlight.reset();
  if (std::abs(clamped - _offset) < 0.01 && std::abs(clamped - current) < 0.01) {
    _pendingOffset.reset();
    return true;
  }
  _offset = clamped;
  _pendingOffset = clamped;
  _pendingRetries = 0;
  _pendingToEnd = toEnd;
  // Where the view goes now: a motion toward the end or the start that was under way is over.
  _headingToEnd = false;
  _headingToStart = false;
  // Refused (the ScrollViewer has not taken the new extent yet, as when a list opens at its end): the offset stays
  // pending, and reapplyPending asks again once the layout has it. Only a fold undoes itself instead (foldShift).
  const bool taken = _horizontal ? scroller.ChangeView(clamped, nullptr, nullptr, true) : scroller.ChangeView(nullptr, clamped, nullptr, true);
  trace("scroll %.1f -> %.1f (asked %.1f): %s", current, clamped, offset, taken ? "taken" : "refused");
  return taken;
}

void HybridListView::scrollTo(double offset, bool animated) {
  _anchorId.reset();
  // An offset from code is one in the content without the shift.
  foldShift(false, "a scroll from code");
  if (!animated) {
    // To the end or past it: on to the end if the rows bound on the way move it. Not 0, also the end of content that
    // fits (as when rows were cleared): that is the start, which the rows that come do not move.
    scrollProgrammatically(offset, offset > 0.5 && offset >= maxOffset() - 0.5);
    // To the start, as Home: rows above the first measured on the way (a shift at rest there) fold to the first row,
    // not to rows above it. Only with a scroll on its way: already there, no motion would end it.
    _headingToStart = offset <= 0.5 && _pendingOffset.has_value();
    syncVisibleCells();
    return;
  }
  // Animated by the ScrollViewer: the cells follow its frames, as for the user's scrolls.
  _pendingOffset.reset();
  const double clamped = std::clamp(offset, 0.0, maxOffset());
  auto scroller = _native->scroller;
  _horizontal ? scroller.ChangeView(clamped, nullptr, nullptr, false) : scroller.ChangeView(nullptr, clamped, nullptr, false);
}

bool HybridListView::clampOffset() {
  const double clamped = std::clamp(_offset, 0.0, maxOffset());
  if (std::abs(clamped - _offset) > 0.5) {
    scrollProgrammatically(clamped);
    return true;
  }
  return false;
}

void HybridListView::alignToAnchor(bool followUp) {
  if (!_anchorId.has_value() || !scrollToAnchorOnly()) {
    return;
  }
  syncVisibleCells();
  // One more pass once the rows newly in view at the anchor measured themselves.
  if (followUp && _anchorId.has_value() && scrollToAnchorOnly()) {
    syncVisibleCells();
  }
}

bool HybridListView::scrollToAnchorOnly() {
  if (!_anchorId.has_value() || _snapshot == nullptr || _viewportWidth <= 0 || _viewportHeight <= 0) {
    return false;
  }
  const auto index = _snapshot->indexOf(*_anchorId);
  if (!index.has_value()) {
    return false;
  }
  // The anchor moves the view anyway: the content's start goes back to its place first.
  foldShift(false, "the anchor");
  const double origin = rowStart(*index);
  const double extent = _extents->extent(*index);
  const double viewport = viewportLength() - leadingPadding() - trailingPadding();
  const double desired = origin - leadingPadding() - (viewport - extent) * _anchorAlignment;
  const double clamped = std::clamp(desired, 0.0, maxOffset());
  if (std::abs(clamped - _offset) < 1.0 / displayScale()) {
    return false;
  }
  scrollProgrammatically(clamped);
  return true;
}

void HybridListView::syncVisibleCells(bool atRest) {
  if (_snapshot == nullptr || _snapshot->empty() || _viewportWidth <= 0 || _viewportHeight <= 0 || _syncing) {
    return;
  }
  const auto snapshot = _snapshot;
  // At the end (End, a fling to the bottom): rows measured there move the end, and the view stays at it.
  // Not in a motion: a scroll of its own would cut the motion short (the final ViewChanged syncs again, at rest).
  const bool atEnd = atRest && !_moving && !_anchorId.has_value() && maxOffset() > 0 && _offset >= maxOffset() - 1;
  const auto initial = desiredRange();
  if (initial == _lastRange && _active.size() == _lastRangeActive) {
    _lastSyncOffset = _offset - leadingPadding() - _shift;
    return;
  }
  const auto start = std::chrono::steady_clock::now();
  SyncScope syncing(*this);
  // Recycle the cells that left the range and bind the rows that came in. Rows that measure shorter than their estimate
  // leave the range short of the viewport's end, so again with the range the measured extents give.
  auto range = initial;
  bool extentChanged = false;
  recycleOutside(range);
  for (int pass = 0; pass < kMaxBindPasses && range.has_value(); ++pass) {
    const bool changed = bindMissing(*range, snapshot);
    if (_snapshot != snapshot) {
      // Cleared by a row render: the clear disposes the cells.
      return;
    }
    if (!changed) {
      break;
    }
    extentChanged = true;
    range = desiredRange();
    recycleOutside(range);
  }
  if (range.has_value()) {
    moveWindow(rowStart(range->first));
    if (range->second - range->first + 1 > 4 * std::max<size_t>(_active.size(), 16)) {
      // Far more rows than cells (a run of collapsed rows, the cap): a prefix sum for each cell.
      for (auto& [index, cell] : _active) {
        placeCell(*cell, index, rowStart(index), *snapshot);
      }
    } else {
      // One prefix sum for the range, then a running offset.
      double main = rowStart(range->first);
      for (size_t index = range->first; index <= range->second; ++index) {
        if (const auto found = _active.find(index); found != _active.end()) {
          placeCell(*found->second, index, main, *snapshot);
        }
        main += _extents->extent(index);
      }
    }
  }
  _lastRange = extentChanged || _budgetExhausted ? std::nullopt : range;
  _lastRangeActive = _active.size();
  _lastSyncOffset = _offset - leadingPadding() - _shift;
  syncing.release();
  if (atEnd && extentChanged && std::abs(_offset - maxOffset()) > 0.5) {
    scrollProgrammatically(maxOffset(), true);
    syncVisibleCells();
  }
  const double elapsed = microsecondsSince(start);
  ++listStats.syncs;
  listStats.syncMicroseconds += elapsed;
  listStats.longestSyncMicroseconds = std::max(listStats.longestSyncMicroseconds, elapsed);
}

void HybridListView::scheduleFill() {
  // At low priority while only rows around the view wait: input and rendering go between the turns that bind them. At
  // normal priority while a row in view has no cell or shows a stale row: low-priority work waits for as long as other
  // work keeps coming, and those rows must not. Input does not go between normal-priority items (measured: a pointer
  // move sent at the start of a second of them came after the last), so a fill is normal only while rows in view wait,
  // and binding those takes a turn or two; the rest of the fills go at low priority.
  const bool urgent = rowsInViewWaiting();
  if (_fillScheduled && (_fillUrgent || !urgent)) {
    return;
  }
  if (_fillScheduled) {
    // A low-priority fill is queued, and rows in view came to wait since (a width change or a snapshot made them stale
    // with this turn's budget spent): one at normal priority goes ahead, and the low one does nothing when it runs.
    ++listStats.fillsUpgraded;
  } else {
    ++listStats.deferredFills;
    _fillQueuedAt = std::chrono::steady_clock::now();
  }
  listStats.urgentFills += urgent ? 1 : 0;
  std::weak_ptr<WinView> weak = sharedView();
  // Taken only once queued: a fill that could not be queued leaves the one queued before (if any) to run.
  const uint64_t generation = _fillGeneration + 1;
  const bool queued = winrt::Microsoft::UI::Dispatching::DispatcherQueue::GetForCurrentThread().TryEnqueue(
      urgent ? winrt::Microsoft::UI::Dispatching::DispatcherQueuePriority::Normal : winrt::Microsoft::UI::Dispatching::DispatcherQueuePriority::Low,
      [weak, generation] {
        auto self = listOf(weak);
        if (self == nullptr || self->_fillGeneration != generation) {
          return;
        }
        try {
          self->_fillScheduled = false;
          self->_fillUrgent = false;
          ++listStats.fillsRun;
          listStats.longestFillWaitMicroseconds = std::max(listStats.longestFillWaitMicroseconds, microsecondsSince(self->_fillQueuedAt));
          self->_lastRange.reset();
          if (self->_anchorId.has_value()) {
            self->alignToAnchor(false);
          }
          self->syncVisibleCells();
          // The rows bound now may have moved the content's start (compensate). (Anchored, the anchor places the view.)
          self->foldAtStartNow();
        } catch (...) {
          reportError();
        }
      });
  if (queued) {
    _fillGeneration = generation;
    _fillScheduled = true;
    _fillUrgent = urgent;
  }
}

bool HybridListView::rowsInViewWaiting() const {
  if (_snapshot == nullptr) {
    return false;
  }
  const auto visible = visibleRange(_offset);
  if (!visible.has_value()) {
    return false;
  }
  for (size_t index = visible->first; index <= visible->second && index < _snapshot->count(); ++index) {
    if (_snapshot->collapsed(index, _horizontal)) {
      continue;
    }
    const auto found = _active.find(index);
    if (found == _active.end() || found->second->stale || found->second->cross != _crossAxis) {
      return true;
    }
  }
  return false;
}

bool HybridListView::freeOverscanCell(const Range& inView, size_t index) {
  // The row around the view farthest from it; with none (every cell on a row in view: the view moved toward the start),
  // the row in view farthest from its start, if farther than `index`.
  auto farthest = _active.end();
  size_t distance = 0;
  for (auto it = _active.begin(); it != _active.end(); ++it) {
    const size_t away = it->first < inView.first ? inView.first - it->first : it->first > inView.second ? it->first - inView.second : 0;
    if (away > distance) {
      distance = away;
      farthest = it;
    }
  }
  if (farthest == _active.end() && !_active.empty() && _active.rbegin()->first > index) {
    farthest = std::prev(_active.end());
  }
  if (farthest == _active.end()) {
    return false;
  }
  recycle(farthest->second);
  _active.erase(farthest);
  _lastRange.reset();
  return true;
}

void HybridListView::armTurn() {
  if (_turnArmed) {
    return;
  }
  _bindBudget = kMaxBindsPerTurn;
  _bindsThisTurn = 0;
  // The budget comes back once this turn of the UI thread is over (before a fill, which runs at low priority). If the
  // queue refuses (shutting down), each sync has its own budget.
  std::weak_ptr<WinView> weak = sharedView();
  _turnArmed = winrt::Microsoft::UI::Dispatching::DispatcherQueue::GetForCurrentThread().TryEnqueue(
      winrt::Microsoft::UI::Dispatching::DispatcherQueuePriority::High, [weak] {
        if (auto self = listOf(weak)) {
          self->_turnArmed = false;
        }
      });
}

void HybridListView::recycleOutside(const std::optional<Range>& range) {
  for (auto it = _active.begin(); it != _active.end();) {
    if (!range.has_value() || it->first < range->first || it->first > range->second) {
      recycle(it->second);
      it = _active.erase(it);
    } else {
      ++it;
    }
  }
}

bool HybridListView::bindMissing(const Range& range, const std::shared_ptr<list::Snapshot>& snapshot) {
  // One view for the whole pass: the rows it binds that measure differently must not move a row out of "in view" that a
  // row bound before it took a cell for (freeOverscanCell), nor bring one in.
  const auto inView = visibleRange(_offset);
  bool extentChanged = false;
  bool stop = false;
  // Whether to go on.
  const auto bindRow = [&](size_t index) {
    if (snapshot->collapsed(index, _horizontal)) {
      return true;
    }
    std::shared_ptr<Cell> cell;
    if (const auto found = _active.find(index); found != _active.end()) {
      if (!found->second->stale && found->second->cross == _crossAxis) {
        return true;
      }
      // Its row as it was, or bound for another width: bound again, in the same cell.
      cell = found->second;
    }
    if (_bindBudget <= 0) {
      // The rest bind on the next turn (SyncScope, scheduleFill).
      _budgetExhausted = true;
      return false;
    }
    if (cell == nullptr) {
      // At the cap, a row in view takes the cell of a row around the view (the farthest); one around it waits.
      if (_active.size() >= kMaxActiveCells && !(inView.has_value() && index >= inView->first && index <= inView->second && freeOverscanCell(*inView, index))) {
        return false;
      }
      cell = dequeue(snapshot->type(index));
      _active[index] = cell;
    }
    extentChanged = std::abs(bind(*cell, index, snapshot)) > 0.25 || extentChanged;
    stop = _snapshot != snapshot;
    return !stop;
  };
  // The rows in view first, then the ones around them nearest first: with the budget or the cells short, the rows on
  // screen have theirs.
  auto visible = inView;
  if (!visible.has_value() || visible->second < range.first || visible->first > range.second) {
    visible = Range{range.first, range.first};
  }
  const size_t first = std::max(range.first, visible->first);
  const size_t last = std::min(range.second, visible->second);
  bool going = true;
  for (size_t index = first; going && index <= last; ++index) {
    going = bindRow(index);
  }
  for (size_t index = last + 1, above = first; going && (index <= range.second || above > range.first);) {
    if (above > range.first) {
      going = bindRow(--above);
    }
    if (going && index <= range.second) {
      going = bindRow(index++);
    }
  }
  if (stop) {
    return false;
  }
  if (!extentChanged) {
    return false;
  }
  // Rows above the viewport that changed size moved the content's start instead (compensate in bind).
  updateContentSize();
  return true;
}

bool HybridListView::bindUntilViewportFilled(const std::shared_ptr<list::Snapshot>& snapshot) {
  if (snapshot->empty()) {
    return false;
  }
  SyncScope syncing(*this);
  bool extentChanged = false;
  for (int pass = 0; pass < kMaxBindPasses; ++pass) {
    const auto range = desiredRange();
    if (!range.has_value()) {
      break;
    }
    const bool changed = bindMissing(*range, snapshot);
    if (_snapshot != snapshot || !changed) {
      break;
    }
    extentChanged = true;
    if (_anchorId.has_value()) {
      scrollToAnchorOnly();
    }
  }
  if (extentChanged) {
    _lastRange.reset();
  }
  return extentChanged;
}

// ------------------------------------------------------------------------------------------- Cells
double HybridListView::bind(Cell& cell, size_t index, const std::shared_ptr<list::Snapshot>& held) {
  if (LayoutRequests::isRunning()) {
    ++listStats.bindsInLayoutRequests;
  }
  _binding = &cell;
  struct Reset {
    Cell*& binding;
    ~Reset() {
      binding = nullptr;
    }
  } reset{_binding};
  const auto& snapshot = *held;
  const auto& itemId = snapshot.id(index);
  const auto explicitWidth = snapshot.width(index);
  const auto explicitHeight = snapshot.height(index);
  auto width = explicitWidth;
  auto height = explicitHeight;
  if (_horizontal) {
    height = height.value_or(_crossAxis);
  } else {
    width = width.value_or(_crossAxis);
  }
  cell.itemId = itemId;
  cell.index = index;
  cell.version = snapshot.version(index);
  cell.cross = _crossAxis;
  cell.explicitWidth = explicitWidth;
  cell.explicitHeight = explicitHeight;
  if (!cell.constrained || cell.constraintWidth != width || cell.constraintHeight != height) {
    cell.constrained = true;
    cell.constraintWidth = width;
    cell.constraintHeight = height;
    const auto node = cell.view->node();
    NLSetWidth(node, width.has_value() ? static_cast<float>(*width) : NAN, NLPoint);
    NLSetHeight(node, height.has_value() ? static_cast<float>(*height) : NAN, NLPoint);
  }
  const auto element = cell.element();
  automation::AutomationProperties::SetPositionInSet(element, static_cast<int32_t>(index + 1));
  automation::AutomationProperties::SetSizeOfSet(element, static_cast<int32_t>(snapshot.count()));
  cell.stale = false;
  --_bindBudget;
  ++_bindsThisTurn;
  listStats.mostBindsPerTurn = std::max(listStats.mostBindsPerTurn, _bindsThisTurn);
  if (_renderer.has_value()) {
    ++listStats.binds;
    // Copied: the render may clear the data source.
    auto renderer = *_renderer;
    bool rendered = true;
    try {
      renderer.callSync(cell.id, std::static_pointer_cast<HybridViewSpec>(cell.view), itemId, static_cast<double>(index));
    } catch (...) {
      rendered = false;
      reportError();
    }
    if (rendered) {
      cell.retriedAfterError = false;
    } else if (!cell.retriedAfterError) {
      // The cell does not show the row recorded for it: React refuses a render while it commits (XAML can lay out inside a
      // commit, and the ScrollViewer's events that layout raises sync the rows), or the render threw. Bound again by a
      // fill, after the current task; once, so a render that throws every time does not run on every turn.
      cell.retriedAfterError = true;
      cell.stale = true;
      scheduleFill();
    }
    if (renderCost > 0) {
      const auto until = std::chrono::steady_clock::now() + std::chrono::duration<double, std::milli>(renderCost);
      while (std::chrono::steady_clock::now() < until) {
      }
    }
  }
  if (_snapshot != held) {
    // Cleared (or replaced) during the render: the caller stops; the extents are the next snapshot's.
    return 0;
  }
  const double previous = _extents->extent(index);
  double next = previous;
  if (const auto explicitExtent = _horizontal ? explicitWidth : explicitHeight) {
    next = *explicitExtent;
  } else {
    const auto& measured = cell.view->frame();
    const double extent = _horizontal ? measured.width : measured.height;
    if (extent > 0) {
      next = extent;
      _measured[itemId] = extent;
    }
  }
  const double delta = next - previous;
  if (std::abs(delta) > 0.25) {
    compensate(index, delta);
    _extents->set(index, next);
  }
  return delta;
}

std::shared_ptr<HybridListView::Cell> HybridListView::dequeue(const std::string& type) {
  auto& state = listNative(*_native);
  auto& pool = _pools[type];
  if (!pool.empty()) {
    auto cell = std::move(pool.back());
    pool.pop_back();
    cell->pooled = false;
    cell->view->setDisplayScale(displayScale());
    // Shown before the render, as a new cell is.
    cell->element().Visibility(mux::Visibility::Visible);
    cell->shown = true;
    return cell;
  }
  auto cell = std::make_shared<Cell>();
  cell->view = std::make_shared<ListCellView>();
  cell->view->setDisplayScale(displayScale());
  cell->view->list = sharedView();
  cell->type = type;
  cell->id = _nextCellId++;
  state.window.Children().Append(cell->element());
  return cell;
}

void HybridListView::recycle(const std::shared_ptr<Cell>& cell) {
  if (cell->pooled) {
    return;
  }
  cell->pooled = true;
  cell->stale = false;
  // The next row it shows gets its own retry: a refused render of that row must not be left on screen for good.
  cell->retriedAfterError = false;
  cell->itemId.reset();
  cell->index.reset();
  cell->version.reset();
  cell->cross = -1;
  cell->explicitWidth.reset();
  cell->explicitHeight.reset();
  auto& state = listNative(*_native);
  const auto element = cell->element();
  // The next row it shows must not take over what happened in this one: its fade or slide, a press under way (it would
  // end as a tap on that row), the keyboard focus (typing would go into that row).
  state.stopAnimationsOf(element);
  if (focusWithin(element)) {
    state.scroller.Focus(mux::FocusState::Programmatic);
  }
  GestureTracker::detached(*cell->view);
  element.Opacity(1);
  element.Translation({0, 0, 0});
  element.Visibility(mux::Visibility::Collapsed);
  cell->shown = false;
  _pools[cell->type].push_back(cell);
}

void HybridListView::disposeCells() {
  auto content = listNative(*_native).window;
  const auto remove = [&content](const std::shared_ptr<Cell>& cell) {
    uint32_t at = 0;
    if (content.Children().IndexOf(cell->element(), at)) {
      content.Children().RemoveAt(at);
    }
    // A press under way on it ends (its views have no parent to put them back).
    GestureTracker::detached(*cell->view);
    cell->view->list.reset();
  };
  for (auto& [index, cell] : _active) {
    remove(cell);
  }
  _active.clear();
  for (const auto& cell : _outgoing) {
    remove(cell);
  }
  _outgoing.clear();
  for (auto& [type, pool] : _pools) {
    for (const auto& cell : pool) {
      remove(cell);
    }
  }
  _pools.clear();
}

void HybridListView::placeCell(Cell& cell, size_t index, double main, const list::Snapshot& snapshot) {
  double place[4];
  cellFrame(index, main, _extents->extent(index), place, snapshot);
  const auto element = cell.element();
  const bool moved = cell.windowBase != _windowBase || !cell.shown;
  // In the window: its offset along the scroll axis from the window's place.
  if (cell.x != place[0] || moved) {
    controls::Canvas::SetLeft(element, _horizontal ? place[0] - _windowBase : place[0]);
  }
  if (cell.y != place[1] || moved) {
    controls::Canvas::SetTop(element, _horizontal ? place[1] : place[1] - _windowBase);
  }
  cell.windowBase = _windowBase;
  cell.x = place[0];
  cell.y = place[1];
  if (!cell.shown) {
    element.Visibility(mux::Visibility::Visible);
    cell.shown = true;
  }
}

void HybridListView::moveWindow(double main) {
  if (std::abs(main - _windowBase) <= kWindowReach) {
    return;
  }
  _windowBase = std::floor(main / kWindowStep) * kWindowStep;
  ++listStats.windowMoves;
  auto window = listNative(*_native).window;
  controls::Canvas::SetLeft(window, _horizontal ? _windowBase : 0);
  controls::Canvas::SetTop(window, _horizontal ? 0 : _windowBase);
  // The rows fading out stay where they are in the content (the active ones are placed by the caller).
  for (const auto& cell : _outgoing) {
    const double main = _horizontal ? cell->x : cell->y;
    _horizontal ? controls::Canvas::SetLeft(cell->element(), main - _windowBase) : controls::Canvas::SetTop(cell->element(), main - _windowBase);
    cell->windowBase = _windowBase;
  }
}

void HybridListView::cellFrame(size_t index, double main, double extent, double place[4], const list::Snapshot& snapshot) const {
  if (_horizontal) {
    place[0] = main;
    place[1] = _padding.top;
    place[2] = extent;
    place[3] = snapshot.height(index).value_or(_crossAxis);
  } else {
    place[0] = _padding.left;
    place[1] = main;
    place[2] = snapshot.width(index).value_or(_crossAxis);
    place[3] = extent;
  }
}

// ------------------------------------------------------------------------------------------- Geometry
double HybridListView::rowStart(size_t index) const {
  return leadingPadding() + _shift + _extents->prefixSum(index);
}

void HybridListView::compensate(size_t index, double delta) {
  // A row that starts above the view's leading edge grows or shrinks toward the content's start: the rows in view stay
  // where they are, also while the ScrollViewer animates or the user pans (a programmatic scroll would cut that short).
  // The content's start moves instead, until the view comes to rest (settleShift). Anchored, the anchor places the view.
  if (!_anchorId.has_value() && rowStart(index) < _offset - 0.25) {
    _shift -= delta;
  }
}

void HybridListView::settleShift() {
  if (_shift == 0 || _anchorId.has_value() || _snapshot == nullptr) {
    return;
  }
  if (foldAtStart()) {
    return;
  }
  // Only near the content's start, where the next motion could reach it. Elsewhere a fold would be a programmatic scroll
  // at every rest, cutting short the next wheel notch. The view stays on the rows it shows.
  if (_offset > std::abs(_shift) + 2 * viewportLength()) {
    return;
  }
  foldShift(true, "at rest near the start");
}

bool HybridListView::foldAtStart(bool scroll) {
  // The view never reaches the content's start while the start is away from its place. A shift toward the end (rows
  // above measured shorter than their estimate) would show a gap above the first row; one toward the start (taller)
  // leaves rows above the first one shown that no scroll reaches, the ScrollViewer being at offset 0. Whatever moves the
  // view (a fling, held Page Up, back-to-back wheel notches, a pan), the shift folds as the view gets there.
  if (_shift == 0 || _anchorId.has_value() || _snapshot == nullptr) {
    return false;
  }
  const bool gap = _shift > 0 && _offset < leadingPadding() + _shift - 0.25;
  const bool wall = _shift < 0 && _offset <= 0.5;
  if (!gap && !wall) {
    return false;
  }
  if (!scroll) {
    if (!gap) {
      return false;
    }
    // In a motion: the shift shrinks to where the view is, so the first row stays at the view's top in this frame and
    // every later one, as at a real start; the view never jumps to the rows the whole shift would bring under it. The
    // motion ends at the content's start with the shift gone, or short of it, where the fold at rest (settleShift) takes
    // the rest with the view, nothing moving on screen.
    const double held = std::max(0.0, _offset - leadingPadding());
    const double delta = held - _shift;
    ++listStats.foldsAtStart;
    ++listStats.startPins;
    if (held == 0) {
      ++listStats.shiftsFolded;
      trace("fold of %.1f (the first row held at the top, the whole shift)", _shift);
    }
    moveStart(delta);
    // The view is where it was in the content; the rows moved under it.
    _lastSyncOffset -= delta;
    if (held == 0 && _offset <= 0.5) {
      scrollProgrammatically(0);
    }
    syncVisibleCells(false);
    return true;
  }
  ++listStats.foldsAtStart;
  trace("fold at the start: %s", gap ? "gap" : _headingToStart ? "heading to the start" : "wall");
  if (gap || _headingToStart) {
    // At the first row, as at a real start; Home and a scroll bar taken to the start go there anyway.
    foldShift(false, gap ? "at the start, a gap" : "at the start, heading there");
    scrollProgrammatically(0);
    syncVisibleCells();
  } else {
    // The rows shown stay where they are; the content grows above them, and the user scrolls on into it.
    foldShift(true, "at the wall");
  }
  return true;
}

bool HybridListView::foldAtStartNow() {
  return foldAtStart(!_moving);
}

void HybridListView::moveStart(double delta) {
  // The content's start and every row move by `delta`; the view does not.
  _shift += delta;
  updateContentSize();
  for (auto& [index, cell] : _active) {
    placeCell(*cell, index, rowStart(index), *_snapshot);
  }
  for (const auto& cell : _outgoing) {
    auto& main = _horizontal ? cell->x : cell->y;
    main += delta;
    _horizontal ? controls::Canvas::SetLeft(cell->element(), main - cell->windowBase) : controls::Canvas::SetTop(cell->element(), main - cell->windowBase);
  }
  _lastRange.reset();
}

void HybridListView::resolveFold(double main) {
  if (!_foldInFlight.has_value()) {
    return;
  }
  const auto fold = std::move(*_foldInFlight);
  _foldInFlight.reset();
  // The user's motion (a wheel notch in the same turn) dropped the fold's scroll before it landed. The ScrollViewer took
  // the fold's offset (its target as ChangeView clamped it), or it moves from where it was before the fold (or before an
  // earlier fold this one added onto): then the rows go back to where they were for it (the shift again, folded at the
  // next rest), so nothing on screen jumps by the shift. Where the ScrollViewer is now (its offset before this event's
  // frame) tells them apart; only if it is at none of them does the next frame's offset decide, by the nearest.
  const auto& scroller = _native->scroller;
  const double current = _horizontal ? scroller.HorizontalOffset() : scroller.VerticalOffset();
  std::optional<double> undo;
  bool matched = std::abs(current - fold.target) <= landing(fold.target);
  for (auto it = fold.dropped.rbegin(); !matched && it != fold.dropped.rend(); ++it) {
    if (std::abs(current - it->first) <= 0.5) {
      matched = true;
      undo = it->second;
    }
  }
  if (!matched) {
    double nearest = std::abs(main - fold.target);
    for (const auto& [from, shift] : fold.dropped) {
      if (std::abs(main - from) < nearest) {
        nearest = std::abs(main - from);
        undo = shift;
      }
    }
  }
  trace("fold resolved: the view at %.1f (next %.1f), fold to %.1f: %s", current, main, fold.target, undo.has_value() ? "dropped, undone" : "landed");
  if (undo.has_value() && _snapshot != nullptr) {
    // `_offset` (the caller sets it) and `_lastSyncOffset` are as before the fold.
    ++listStats.foldsUndone;
    moveStart(*undo);
  }
}

void HybridListView::foldOnItsWay(const std::optional<FoldInFlight>& before, double from, double shift) {
  FoldInFlight fold;
  fold.target = _pendingOffset.value_or(_offset);
  if (before.has_value()) {
    // Dropped as well, the earlier folds' scrolls left the view where they started: their shifts and this one's go back.
    for (const auto& [place, earlier] : before->dropped) {
      fold.dropped.emplace_back(place, earlier + shift);
    }
  }
  fold.dropped.emplace_back(from, shift);
  _foldInFlight = std::move(fold);
}

void HybridListView::foldShift(bool keepView, const char* why) {
  if (_shift == 0 || _snapshot == nullptr) {
    return;
  }
  const double shift = _shift;
  ++listStats.shiftsFolded;
  // The rows go to their places without the shift; the view goes with them (nothing moves on screen), or, at the start of
  // the content, to the first row.
  moveStart(-shift);
  trace("fold of %.1f (%s), %s", shift, why, keepView ? "the view with the rows" : "the view stays");
  if (keepView) {
    // The rows in view are where they were in the content without the shift (`_lastSyncOffset` is in it).
    const double from = _offset;
    // Copied: scrollProgrammatically forgets a fold on its way, which this one adds onto (or which stays, if refused).
    const auto before = _foldInFlight;
    const auto pendingBefore = _pendingOffset;
    const bool toEndBefore = _pendingToEnd;
    if (!scrollProgrammatically(_offset - shift)) {
      // The ScrollViewer refused the change: the view stays, and the rows go back with the shift, folded at the next
      // rest.
      _pendingOffset = pendingBefore;
      _pendingToEnd = toEndBefore;
      _foldInFlight = before;
      _offset = from;
      moveStart(shift);
    } else if (_pendingOffset.has_value()) {
      foldOnItsWay(before, from, shift);
    }
  } else {
    // The view stays where it is: the content's start moved under it.
    _lastSyncOffset += shift;
    if (!_anchorId.has_value() && _offset <= 0.5) {
      scrollProgrammatically(0);
    }
  }
  // The rows for where the view is now (a sync running, or the scroll after this, does it otherwise).
  syncVisibleCells();
}

double HybridListView::leadingPadding() const {
  return _horizontal ? _padding.left : _padding.top;
}

double HybridListView::trailingPadding() const {
  return _horizontal ? _padding.right : _padding.bottom;
}

double HybridListView::viewportLength() const {
  return _horizontal ? _viewportWidth : _viewportHeight;
}

double HybridListView::maxOffset() const {
  return std::max(0.0, (_horizontal ? _contentWidth : _contentHeight) - viewportLength());
}

void HybridListView::updateContentSize() {
  const double length = leadingPadding() + _shift + _extents->total() + trailingPadding();
  double width = 0;
  double height = 0;
  if (_horizontal) {
    width = std::max(_viewportWidth, length);
    height = std::max(_viewportHeight, _crossAxis + _padding.top + _padding.bottom);
  } else {
    width = std::max(_viewportWidth, _crossAxis + _padding.left + _padding.right);
    height = std::max(_viewportHeight, length);
  }
  if (width == _contentWidth && height == _contentHeight) {
    return;
  }
  _contentWidth = width;
  _contentHeight = height;
  if (length > kPreciseLength && !_lengthReported) {
    _lengthReported = true;
    ++listStats.lengthReports;
    char message[400];
    std::snprintf(message, sizeof(message),
                  "This List's content is %.0f points long. Windows scrolls and places content precisely up to 16,777,216 points (WinUI keeps "
                  "positions in 32-bit floats); past that, scrolling moves in steps of 2 points or more. Keep a list shorter (sections, paging).",
                  length);
    GlobalErrorHandler::reportError(ErrorSource::UICallback, std::make_exception_ptr(std::length_error(message)));
  }
  auto content = listNative(*_native).content;
  content.Width(width);
  content.Height(height);
}

list::Extents HybridListView::makeExtents() const {
  const auto& snapshot = *_snapshot;
  const size_t count = snapshot.count();
  if (count == 0) {
    return {};
  }
  std::optional<double> uniform;
  if (snapshot.uniformMainExtent(_horizontal, uniform)) {
    if (uniform.has_value()) {
      return list::Extents(count, *uniform);
    }
    if (_measured.empty()) {
      return list::Extents(count, _estimate);
    }
  }
  std::vector<double> extents(count, _estimate);
  for (size_t index = 0; index < count; ++index) {
    if (const auto explicitExtent = snapshot.explicitMainExtent(index, _horizontal)) {
      extents[index] = *explicitExtent;
    } else if (!_measured.empty()) {
      if (const auto found = _measured.find(snapshot.id(index)); found != _measured.end()) {
        extents[index] = found->second;
      }
    }
  }
  return list::Extents(std::move(extents));
}

std::optional<HybridListView::Range> HybridListView::desiredRange() const {
  if (_extents->count() == 0) {
    return std::nullopt;
  }
  const double viewport = viewportLength();
  if (viewport <= 0) {
    return std::nullopt;
  }
  const double start = _offset - leadingPadding() - _shift;
  const double end = start + viewport;
  // A big jump in one frame (a scroll bar drag, a far anchor) binds only the viewport, without the rows around it.
  const double overscan = std::abs(start - _lastSyncOffset) > viewport * 0.6 ? 0.0 : std::min(120.0, std::max(64.0, viewport * 0.18));
  const auto first = _extents->indexAt(std::max(0.0, start - overscan));
  const auto last = _extents->indexAt(std::max(0.0, end + overscan));
  if (!first.has_value() || !last.has_value()) {
    return std::nullopt;
  }
  return Range{*first, std::min(_extents->count() - 1, std::max(*first, *last))};
}

std::optional<HybridListView::Range> HybridListView::visibleRange(double offset) const {
  if (_extents->count() == 0 || viewportLength() <= 0) {
    return std::nullopt;
  }
  const double start = offset - leadingPadding() - _shift;
  const double end = start + viewportLength();
  if (end <= 0 || start >= _extents->total()) {
    return std::nullopt;
  }
  const auto first = _extents->indexAt(std::max(0.0, start));
  const auto last = _extents->indexAt(std::max(0.0, std::min(_extents->total() - 0.001, end)));
  if (!first.has_value() || !last.has_value()) {
    return std::nullopt;
  }
  return Range{*first, std::max(*first, *last)};
}

// ------------------------------------------------------------------------------------------- Tests
HybridListView::Metrics HybridListView::metrics() const {
  Metrics metrics;
  metrics.items = _snapshot == nullptr ? 0 : _snapshot->count();
  metrics.active = _active.size();
  for (const auto& [type, pool] : _pools) {
    metrics.pooled += pool.size();
  }
  metrics.outgoing = _outgoing.size();
  metrics.mounted = listNative(*_native).window.Children().Size();
  metrics.horizontal = _horizontal;
  metrics.restChecksInMotion = _restChecksInMotion;
  auto scroller = _native->scroller;
  metrics.offset = _horizontal ? scroller.HorizontalOffset() : scroller.VerticalOffset();
  metrics.maxOffset = maxOffset();
  metrics.contentLength = _horizontal ? _contentWidth : _contentHeight;
  metrics.viewportLength = viewportLength();
  metrics.anchored = _anchorId.has_value();
  metrics.shift = _shift;
  metrics.pending = _pendingOffset.has_value();
  metrics.fillScheduled = _fillScheduled;
  metrics.fillUrgent = _fillScheduled && _fillUrgent;
  metrics.bindBudget = _turnArmed ? _bindBudget : kMaxBindsPerTurn;
  metrics.moving = _moving;
  metrics.quietChecks = _quietChecks;
  metrics.inputAhead = _inputAhead;
  metrics.pendingOffset = _pendingOffset.value_or(NAN);
  if (_foldInFlight.has_value() && !_foldInFlight->dropped.empty()) {
    metrics.foldTarget = _foldInFlight->target;
    metrics.foldShift = _foldInFlight->dropped.front().second;
  }
  for (const auto& [index, cell] : _active) {
    metrics.staleRows += cell->stale || cell->cross != _crossAxis ? 1 : 0;
  }
  metrics.refreshing = _refreshing;
  const auto& state = listNative(*_native);
  metrics.refreshShown = state.ring != nullptr && state.ring.Visibility() == mux::Visibility::Visible && state.ring.IsActive();
  metrics.rowsHeldAgainstPull = _rowsHeld;
  if (state.refresh != nullptr) {
    if (const auto visualizer = state.refresh.Visualizer()) {
      metrics.pullSize = visualizer.ActualHeight();
    }
  }
  // The rows the ScrollViewer shows (its offset), not the ones the list synced for.
  if (const auto visible = visibleRange(metrics.offset)) {
    metrics.firstVisible = static_cast<int64_t>(visible->first);
    metrics.lastVisible = static_cast<int64_t>(visible->second);
    for (size_t index = visible->first; index <= visible->second; ++index) {
      if (_snapshot != nullptr && index < _snapshot->count() && _snapshot->collapsed(index, _horizontal)) {
        // Nothing to show.
        continue;
      }
      const auto found = _active.find(index);
      if (found == _active.end()) {
        if (_active.size() < kMaxActiveCells && metrics.blankReason.empty()) {
          metrics.blankReason = "row " + std::to_string(index) + " has no cell";
        }
        ++(_active.size() >= kMaxActiveCells ? metrics.overCap : metrics.blank);
        continue;
      }
      const auto& cell = *found->second;
      const auto& size = cell.view->frame();
      const double expected = rowStart(index);
      const double placed = _horizontal ? cell.x : cell.y;
      const double along = _horizontal ? size.width : size.height;
      const double across = _horizontal ? size.height : size.width;
      // A row under half a physical pixel along the axis lays out to no size on the pixel grid: nothing to show.
      const bool sizeless = _extents->extent(index) * displayScale() < 0.5;
      if (cell.element().Visibility() != mux::Visibility::Visible || across <= 0 || (along <= 0 && !sizeless) || std::abs(placed - expected) > 0.5) {
        if (metrics.blankReason.empty()) {
          char reason[200];
          std::snprintf(reason, sizeof(reason), "row %zu: %s, %.1f by %.1f, placed at %.1f for %.1f", index,
                        cell.element().Visibility() == mux::Visibility::Visible ? "shown" : "hidden", along, across, placed, expected);
          metrics.blankReason = reason;
        }
        ++metrics.blank;
      }
    }
  }
  for (const auto& [element, animation] : state.animations) {
    for (const auto& [type, pool] : _pools) {
      for (const auto& cell : pool) {
        metrics.pooledAnimating += cell->element() == element ? 1 : 0;
      }
    }
  }
  return metrics;
}

std::shared_ptr<ListCellView> HybridListView::cellAt(size_t index) const {
  const auto found = _active.find(index);
  return found == _active.end() ? nullptr : found->second->view;
}

double HybridListView::cellOffset(size_t index) const {
  const auto found = _active.find(index);
  if (found == _active.end()) {
    return -1;
  }
  return _horizontal ? found->second->x : found->second->y;
}

HybridListView::Stats HybridListView::stats() {
  auto stats = listStats;
  stats.cellsCreated = cellsCreated.load();
  stats.cellsLive = cellsLive.load();
  stats.errorsReported = errorsReported.load();
  return stats;
}

void HybridListView::setRenderCost(double milliseconds) {
  renderCost = std::max(0.0, milliseconds);
}

void HybridListView::setTrace(std::function<void(const HybridListView&, const std::string&)> sink) {
  traceSink = std::move(sink);
}

void HybridListView::trace(const char* pattern, ...) const {
  if (!traceSink) {
    return;
  }
  char line[400];
  va_list arguments;
  va_start(arguments, pattern);
  std::vsnprintf(line, sizeof(line), pattern, arguments);
  va_end(arguments);
  traceSink(*this, line);
}

void HybridListView::resetSyncTiming() {
  listStats.syncs = 0;
  listStats.syncMicroseconds = 0;
  listStats.longestSyncMicroseconds = 0;
}

} // namespace margelo::nitro::renderer
