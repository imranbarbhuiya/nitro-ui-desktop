#include "ListModel.hpp"
#include "NativeElement.hpp"
#include <NitroModules/GlobalErrorHandler.hpp>
#include <NitroUIRenderer/HybridAnimator.hpp>
#include <NitroUIRenderer/HybridListView.hpp>
#include <chrono>
#include <cmath>

namespace margelo::nitro::renderer {

namespace controls = mux::Controls;
namespace automation = mux::Automation;
using winrt::Windows::Foundation::IInspectable;

namespace {

HybridListView::Stats listStats;

/** Inserted rows fade in, deleted ones fade out and moved ones slide, for as long as on macOS. */
constexpr double kAnimationSeconds = 0.2;
/**
 Most bind passes per sync. Each pass binds the rows the previous pass's measurements brought into the viewport, and
 stops once none are missing (macOS).
 */
constexpr int kMaxBindPasses = 48;
/** How many times a programmatic scroll the ScrollViewer clamped (its extent was not updated yet) is asked again. */
constexpr int kPendingRetries = 3;

void reportError() {
  GlobalErrorHandler::reportError(ErrorSource::UICallback, std::current_exception());
}

/** The list's XAML and handlers, released with the rest of the view's XAML on the UI thread. */
struct ListNative {
  controls::ScrollViewer scroller{nullptr};
  controls::Canvas content{nullptr};
  controls::RefreshContainer refresh{nullptr};
  controls::ProgressRing ring{nullptr};
  controls::ScrollViewer::ViewChanging_revoker viewChanging;
  controls::ScrollViewer::ViewChanged_revoker viewChanged;
  controls::ScrollViewer::DirectManipulationStarted_revoker manipulation;
  mux::UIElement::KeyDown_revoker keyDown;
  mux::FrameworkElement::Loaded_revoker loaded;
  controls::RefreshContainer::RefreshRequested_revoker refreshRequested;
  /** Added for handled events too: the ScrollViewer handles the wheel and the scroll bars handle presses. */
  IInspectable wheel{nullptr};
  IInspectable pressed{nullptr};
  /** The running snapshot animations, stopped when they end or another snapshot comes. */
  winrt::Microsoft::UI::Dispatching::DispatcherQueueTimer timer{nullptr};
  std::vector<std::pair<mux::UIElement, winrt::Microsoft::UI::Composition::CompositionAnimation>> animations;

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
    if (scroller != nullptr) {
      if (wheel != nullptr) {
        scroller.RemoveHandler(mux::UIElement::PointerWheelChangedEvent(), wheel);
      }
      if (pressed != nullptr) {
        scroller.RemoveHandler(mux::UIElement::PointerPressedEvent(), pressed);
      }
    }
  }
};

ListNative& listNative(NativeElement& native) {
  return *std::static_pointer_cast<ListNative>(native.extension);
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

double microsecondsSince(std::chrono::steady_clock::time_point start) {
  return std::chrono::duration<double, std::micro>(std::chrono::steady_clock::now() - start).count();
}

std::shared_ptr<HybridListView> listOf(const std::weak_ptr<WinView>& weak) {
  return std::dynamic_pointer_cast<HybridListView>(weak.lock());
}

} // namespace

// ------------------------------------------------------------------------------------------- Cells
ListCellView::ListCellView() {
  ++listStats.cellsCreated;
  ++listStats.cellsLive;
  // A row for UI Automation: a list item named after the text in it, with its position in the list.
  winrt::get_self<winrt::NitroWin::implementation::NitroPanel>(_native->panel)->listItem = true;
}

ListCellView::~ListCellView() {
  --listStats.cellsLive;
}

void ListCellView::frameChanged() {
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

// ------------------------------------------------------------------------------------------- Setup
HybridListView::HybridListView(const QueueMicrotask& queueMicrotask)
    : WinView(Kind::Scroll), _queueMicrotask(queueMicrotask), _extents(std::make_unique<list::Extents>()) {
  auto state = std::make_shared<ListNative>();
  auto scroller = _native->scroller;
  // The rows go into a Canvas as large as the content, at their offsets; the panel of a scroll view stays unused.
  controls::Canvas content;
  content.HorizontalAlignment(mux::HorizontalAlignment::Left);
  content.VerticalAlignment(mux::VerticalAlignment::Top);
  scroller.Content(content);
  scroller.ZoomMode(controls::ZoomMode::Disabled);
  // A tab stop, so the keyboard scrolls it once it has focus; hit-testable over empty space for the wheel and touch.
  scroller.IsTabStop(true);
  scroller.Background(mux::Media::SolidColorBrush(winrt::Microsoft::UI::Colors::Transparent()));
  automation::AutomationProperties::SetAutomationControlType(scroller, automation::Peers::AutomationControlType::List);
  state->scroller = scroller;
  state->content = content;
  _native->extension = std::move(state);
  updateScrollBars();
  updateScrollAnchoring();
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
        self->viewChanging(args.NextView().HorizontalOffset(), args.NextView().VerticalOffset(), scrollable > 0 && final >= scrollable - 0.5);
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
      self->userScrolled();
    }
  });
  state.wheel = winrt::box_value(mux::Input::PointerEventHandler([weak](IInspectable const&, mux::Input::PointerRoutedEventArgs const&) {
    if (auto self = listOf(weak)) {
      self->userScrolled();
    }
  }));
  state.scroller.AddHandler(mux::UIElement::PointerWheelChangedEvent(), state.wheel, true);
  state.pressed = winrt::box_value(mux::Input::PointerEventHandler([weak](IInspectable const& sender, mux::Input::PointerRoutedEventArgs const& args) {
    auto self = listOf(weak);
    if (self == nullptr) {
      return;
    }
    const auto viewer = sender.as<controls::ScrollViewer>();
    if (inScrollBar(args.OriginalSource().try_as<mux::DependencyObject>(), viewer)) {
      self->userScrolled();
    } else if (!args.Handled()) {
      // A click on the list (not on a control or a tappable row) gives it keyboard focus, as a scroll view does.
      viewer.Focus(mux::FocusState::Pointer);
    }
  }));
  state.scroller.AddHandler(mux::UIElement::PointerPressedEvent(), state.pressed, true);
  // A programmatic scroll asked before the ScrollViewer was laid out, or clamped to an extent from before the content
  // grew, lands once the extent is there.
  const auto extentChanged = [weak](mux::DependencyObject const&, mux::DependencyProperty const&) {
    if (auto self = listOf(weak)) {
      self->reapplyPending();
    }
  };
  state.scroller.RegisterPropertyChangedCallback(controls::ScrollViewer::ScrollableHeightProperty(), extentChanged);
  state.scroller.RegisterPropertyChangedCallback(controls::ScrollViewer::ScrollableWidthProperty(), extentChanged);
  state.loaded = state.scroller.Loaded(winrt::auto_revoke, [weak](auto&&, auto&&) {
    if (auto self = listOf(weak)) {
      self->reapplyPending();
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
      case VirtualKey::Up:
      case VirtualKey::Down:
      case VirtualKey::Left:
      case VirtualKey::Right:
      case VirtualKey::PageUp:
      case VirtualKey::PageDown:
      case VirtualKey::Home:
      case VirtualKey::End:
      case VirtualKey::Space:
        self->userScrolled();
        break;
      default:
        break;
    }
  });
}

void HybridListView::updateScrollBars() {
  // Only the scroll axis scrolls; the other is the viewport's, so rows fill it. Hidden keeps the axis scrollable
  // without its indicator.
  auto scroller = _native->scroller;
  const auto visibility = [](bool shows) { return shows ? controls::ScrollBarVisibility::Auto : controls::ScrollBarVisibility::Hidden; };
  if (_horizontal) {
    scroller.HorizontalScrollMode(controls::ScrollMode::Enabled);
    scroller.HorizontalScrollBarVisibility(visibility(_showsHorizontal));
    scroller.VerticalScrollMode(controls::ScrollMode::Disabled);
    scroller.VerticalScrollBarVisibility(controls::ScrollBarVisibility::Disabled);
  } else {
    scroller.VerticalScrollMode(controls::ScrollMode::Enabled);
    scroller.VerticalScrollBarVisibility(visibility(_showsVertical));
    scroller.HorizontalScrollMode(controls::ScrollMode::Disabled);
    scroller.HorizontalScrollBarVisibility(controls::ScrollBarVisibility::Disabled);
  }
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
  }
  _horizontal = horizontal;
  updateScrollBars();
  updateScrollAnchoring();
}

void HybridListView::setAnchorItemId(const std::optional<std::string>& id, const std::optional<double>& alignment) {
  _anchorAlignment = alignment.value_or(0);
  _anchorId = id;
  updateScrollAnchoring();
  // This runs inside a React commit, where binding rows with `flushSync` is not allowed.
  scheduleApply();
}

void HybridListView::setEstimatedItemSize(const std::optional<double>& size) {
  const double estimate = size.value_or(44);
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
  scheduleApply();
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
      surface.Children().RemoveAt(at);
      controls::RefreshContainer container;
      container.Content(state.scroller);
      surface.Children().InsertAt(at, container);
      std::weak_ptr<WinView> weak = sharedView();
      state.refreshRequested = container.RefreshRequested(winrt::auto_revoke, [weak](auto&&, controls::RefreshRequestedEventArgs const& args) {
        // The list's own indicator shows the refresh from here on, while JS says it runs.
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
      state.refreshRequested.revoke();
      auto surface = _native->surface;
      uint32_t at = 0;
      if (surface.Children().IndexOf(state.refresh, at)) {
        surface.Children().RemoveAt(at);
        state.refresh.Content(nullptr);
        surface.Children().InsertAt(at, state.scroller);
      }
      state.refresh = nullptr;
    }
  }
  updateRefreshIndicator();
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
  if (!_refreshConfigured || _refreshing || !_onRefresh.has_value()) {
    return;
  }
  // Copied: the callback may replace or clear the refresh control.
  auto callback = *_onRefresh;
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
    disposeCells();
    updateContentSize();
    scrollProgrammatically(0);
    return;
  }

  const auto previous = _snapshot;
  const auto& target = *update.snapshot;
  _snapshot = update.snapshot;
  _renderer = update.renderer;
  _onApplied = update.onApplied;
  _lastRange.reset();
  const bool animate = update.animated && HybridAnimator::animationsEnabled() && previous != nullptr;

  // The cells shown now, by row id, with where they are.
  std::unordered_map<std::string, std::shared_ptr<Cell>> oldCells;
  std::unordered_map<std::string, std::pair<double, double>> oldPlaces;
  for (auto& [index, cell] : _active) {
    if (cell->itemId.has_value()) {
      oldPlaces[*cell->itemId] = {cell->x, cell->y};
      oldCells[*cell->itemId] = cell;
    } else {
      recycle(cell);
    }
  }
  // Until the rows are bound and placed, a scroll (the anchor or clamp below) must not sync the cells.
  _syncing = true;
  _active.clear();
  *_extents = makeExtents();
  updateContentSize();
  if (_anchorId.has_value()) {
    scrollToAnchorOnly();
  } else {
    clampOffset();
  }
  const auto range = desiredRange();

  // Kept, outgoing (deleted) or recycled.
  std::vector<std::shared_ptr<Cell>> outgoing;
  std::unordered_map<size_t, std::shared_ptr<Cell>> kept;
  for (auto& [id, cell] : oldCells) {
    if (const auto index = target.indexOf(id, cell->index)) {
      if (range.has_value() && *index >= range->first && *index <= range->second && cell->type == target.type(*index)) {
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

  std::vector<std::shared_ptr<Cell>> inserted;
  bool extentChanged = false;
  if (range.has_value()) {
    for (size_t index = range->first; index <= range->second; ++index) {
      const bool isNew = animate && !previous->indexOf(target.id(index), index).has_value();
      if (const auto found = kept.find(index); found != kept.end()) {
        const auto& cell = found->second;
        _active[index] = cell;
        const bool rebind = crossAxisChanged || cell->version != target.version(index) || cell->index != index || cell->cross != _crossAxis ||
                            cell->explicitWidth != target.width(index) || cell->explicitHeight != target.height(index);
        if (rebind && std::abs(bind(*cell, index)) > 0.25) {
          extentChanged = true;
        }
      } else {
        auto cell = dequeue(target.type(index));
        _active[index] = cell;
        if (std::abs(bind(*cell, index)) > 0.25) {
          extentChanged = true;
        }
        if (isNew) {
          inserted.push_back(cell);
        }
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
  if (bindUntilViewportFilled()) {
    extentChanged = true;
  }
  // The anchor and clamp scrolls may have moved the range off some of the rows bound above.
  recycleOutside(desiredRange());
  std::erase_if(inserted, [this](const auto& cell) {
    return !cell->index.has_value() || _active.count(*cell->index) == 0 || _active[*cell->index] != cell;
  });

  // Final places; moved rows start where they were.
  auto& state = listNative(*_native);
  state.stopAnimations();
  std::vector<std::pair<std::shared_ptr<Cell>, std::pair<double, double>>> moved;
  for (auto& [index, cell] : _active) {
    placeCell(*cell, index);
    if (animate) {
      if (const auto old = oldPlaces.find(target.id(index)); old != oldPlaces.end() && (old->second.first != cell->x || old->second.second != cell->y)) {
        moved.push_back({cell, old->second});
      }
    }
  }
  _syncing = false;
  if (!_anchorId.has_value() && !extentChanged && !clamped) {
    const auto finalRange = desiredRange();
    _lastRange = finalRange == range ? finalRange : std::nullopt;
  } else {
    _lastRange.reset();
  }
  // Measured extents of deleted rows go once the map has grown noticeably.
  if (_measured.size() > std::max<size_t>(256, target.count())) {
    std::erase_if(_measured, [&target](const auto& entry) { return !target.indexOf(entry.first).has_value(); });
  }

  if (animate && (!outgoing.empty() || !inserted.empty() || !moved.empty())) {
    _outgoing = std::move(outgoing);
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
    _syncing = true;
    for (auto& [index, cell] : _active) {
      if (index < _snapshot->count()) {
        bind(*cell, index);
      }
    }
    _syncing = false;
    updateContentSize();
  }
  if (_anchorId.has_value()) {
    alignToAnchor(true);
  } else {
    clampOffset();
    syncVisibleCells();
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
  _measured[_snapshot->id(index)] = extent;
  _extents->set(index, extent);
  _lastRange.reset();
  if (_sizeRepositionScheduled) {
    return;
  }
  _sizeRepositionScheduled = true;
  std::weak_ptr<WinView> weak = sharedView();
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
      } else {
        self->syncVisibleCells();
      }
    } catch (...) {
      reportError();
    }
  });
}

// ------------------------------------------------------------------------------------------- Scrolling
void HybridListView::viewChanging(double x, double y, bool towardEnd) {
  if (_pendingOffset.has_value()) {
    return;
  }
  // Kept for the whole motion: the ScrollViewer's anchoring shifts its final view as rows on the way measure themselves.
  _headingToEnd = _headingToEnd || towardEnd;
  // The offset of the coming frame: the rows are there when it renders. The ScrollViewer moves the view: no
  // programmatic scroll may cut that short.
  _offset = _horizontal ? x : y;
  syncVisibleCells(false);
}

void HybridListView::viewChanged(double x, double y, bool final) {
  const double main = _horizontal ? x : y;
  if (_pendingOffset.has_value()) {
    if (final) {
      if (std::abs(main - *_pendingOffset) <= 0.5) {
        _pendingOffset.reset();
      } else if (_pendingRetries < kPendingRetries && *_pendingOffset <= maxOffset() + 0.5) {
        // Clamped to an extent from before the content grew: ask again.
        ++_pendingRetries;
        const double target = *_pendingOffset;
        auto scroller = _native->scroller;
        _horizontal ? scroller.ChangeView(target, nullptr, nullptr, true) : scroller.ChangeView(nullptr, target, nullptr, true);
      } else {
        _pendingOffset.reset();
        _offset = main;
        syncVisibleCells();
      }
    }
  } else {
    _offset = main;
    syncVisibleCells();
    // The ScrollViewer went to the end (End, a fling, a scroll bar drag to the bottom); the rows measured on the way
    // moved it. The view goes to the end the content has now.
    if (final && _headingToEnd) {
      _headingToEnd = false;
      if (!_anchorId.has_value() && std::abs(_offset - maxOffset()) > 0.5 && _offset >= maxOffset() - viewportLength()) {
        scrollProgrammatically(maxOffset());
        syncVisibleCells();
      }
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

void HybridListView::userScrolled() {
  _anchorId.reset();
  _pendingOffset.reset();
  updateScrollAnchoring();
}

void HybridListView::reapplyPending() {
  if (!_pendingOffset.has_value()) {
    return;
  }
  auto scroller = _native->scroller;
  const double current = _horizontal ? scroller.HorizontalOffset() : scroller.VerticalOffset();
  const double scrollable = _horizontal ? scroller.ScrollableWidth() : scroller.ScrollableHeight();
  if (std::abs(current - *_pendingOffset) <= 0.5 || *_pendingOffset > scrollable + 0.5) {
    return;
  }
  const double target = *_pendingOffset;
  _horizontal ? scroller.ChangeView(target, nullptr, nullptr, true) : scroller.ChangeView(nullptr, target, nullptr, true);
}

void HybridListView::updateScrollAnchoring() {
  // Rows that measure differently from their estimate above the viewport would move the rows in view. The ScrollViewer's
  // own anchoring keeps the cell in view where it was, also while it animates or the user pans (a programmatic scroll
  // there would cancel that). An anchor row positions the list itself instead.
  auto scroller = _native->scroller;
  const double ratio = _anchorId.has_value() ? NAN : 0.0;
  scroller.VerticalAnchorRatio(_horizontal ? NAN : ratio);
  scroller.HorizontalAnchorRatio(_horizontal ? ratio : NAN);
}

void HybridListView::scrollProgrammatically(double offset) {
  const double clamped = std::clamp(offset, 0.0, maxOffset());
  auto scroller = _native->scroller;
  const double current = _horizontal ? scroller.HorizontalOffset() : scroller.VerticalOffset();
  if (std::abs(clamped - _offset) < 0.01 && std::abs(clamped - current) < 0.01) {
    _pendingOffset.reset();
    return;
  }
  _offset = clamped;
  _pendingOffset = clamped;
  _pendingRetries = 0;
  _horizontal ? scroller.ChangeView(clamped, nullptr, nullptr, true) : scroller.ChangeView(nullptr, clamped, nullptr, true);
}

void HybridListView::scrollTo(double offset, bool animated) {
  _anchorId.reset();
  if (!animated) {
    scrollProgrammatically(offset);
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
  const double origin = leadingPadding() + _extents->prefixSum(*index);
  const double extent = _extents->extent(*index);
  const double viewport = viewportLength() - leadingPadding() - trailingPadding();
  const double desired = origin - leadingPadding() - (viewport - extent) * _anchorAlignment;
  const double clamped = std::clamp(desired, 0.0, maxOffset());
  if (std::abs(clamped - _offset) < 1.0 / WinContext::scale()) {
    return false;
  }
  scrollProgrammatically(clamped);
  return true;
}

void HybridListView::syncVisibleCells(bool atRest) {
  if (_snapshot == nullptr || _snapshot->empty() || _viewportWidth <= 0 || _viewportHeight <= 0 || _syncing) {
    return;
  }
  // At the end (End, a fling to the bottom): rows measured there move the end, and the view stays at it.
  const bool atEnd = atRest && !_anchorId.has_value() && maxOffset() > 0 && _offset >= maxOffset() - 1;
  const auto initial = desiredRange();
  if (initial == _lastRange && _active.size() == (initial.has_value() ? initial->second - initial->first + 1 : 0)) {
    _lastSyncOffset = _offset - leadingPadding();
    return;
  }
  const auto start = std::chrono::steady_clock::now();
  _syncing = true;
  // Recycle the cells that left the range and bind the rows that came in. Rows that measure shorter than their estimate
  // leave the range short of the viewport's end, so again with the range the measured extents give.
  auto range = initial;
  bool extentChanged = false;
  recycleOutside(range);
  for (int pass = 0; pass < kMaxBindPasses && range.has_value(); ++pass) {
    if (!bindMissing(*range)) {
      break;
    }
    extentChanged = true;
    range = desiredRange();
    recycleOutside(range);
  }
  if (range.has_value()) {
    for (size_t index = range->first; index <= range->second; ++index) {
      if (const auto found = _active.find(index); found != _active.end()) {
        placeCell(*found->second, index);
      }
    }
  }
  _lastRange = extentChanged ? std::nullopt : range;
  _lastSyncOffset = _offset - leadingPadding();
  _syncing = false;
  if (atEnd && extentChanged && std::abs(_offset - maxOffset()) > 0.5) {
    scrollProgrammatically(maxOffset());
    syncVisibleCells();
  }
  const double elapsed = microsecondsSince(start);
  ++listStats.syncs;
  listStats.syncMicroseconds += elapsed;
  listStats.longestSyncMicroseconds = std::max(listStats.longestSyncMicroseconds, elapsed);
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

bool HybridListView::bindMissing(const Range& range) {
  bool extentChanged = false;
  for (size_t index = range.first; index <= range.second; ++index) {
    if (_active.count(index) != 0) {
      continue;
    }
    auto cell = dequeue(_snapshot->type(index));
    _active[index] = cell;
    extentChanged = std::abs(bind(*cell, index)) > 0.25 || extentChanged;
  }
  if (!extentChanged) {
    return false;
  }
  // Rows above the viewport that changed size would move the rows in view: the ScrollViewer's anchoring keeps those
  // where they are once the cells are placed (updateScrollAnchoring), as macOS does by moving the offset.
  updateContentSize();
  return true;
}

bool HybridListView::bindUntilViewportFilled() {
  if (_snapshot == nullptr || _snapshot->empty()) {
    return false;
  }
  const bool wasSyncing = _syncing;
  _syncing = true;
  bool extentChanged = false;
  for (int pass = 0; pass < kMaxBindPasses; ++pass) {
    const auto range = desiredRange();
    if (!range.has_value() || !bindMissing(*range)) {
      break;
    }
    extentChanged = true;
    if (_anchorId.has_value()) {
      scrollToAnchorOnly();
    }
  }
  _syncing = wasSyncing;
  if (extentChanged) {
    _lastRange.reset();
  }
  return extentChanged;
}

// ------------------------------------------------------------------------------------------- Cells
double HybridListView::bind(Cell& cell, size_t index) {
  _binding = &cell;
  struct Reset {
    Cell*& binding;
    ~Reset() {
      binding = nullptr;
    }
  } reset{_binding};
  const auto& snapshot = *_snapshot;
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
  if (_renderer.has_value()) {
    ++listStats.binds;
    // Copied: the render may clear the data source.
    auto renderer = *_renderer;
    try {
      renderer.callSync(cell.id, std::static_pointer_cast<HybridViewSpec>(cell.view), itemId, static_cast<double>(index));
    } catch (...) {
      reportError();
    }
  }
  if (_snapshot == nullptr || index >= _snapshot->count()) {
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
    _extents->set(index, next);
  }
  return delta;
}

std::shared_ptr<HybridListView::Cell> HybridListView::dequeue(const std::string& type) {
  auto& pool = _pools[type];
  if (!pool.empty()) {
    auto cell = std::move(pool.back());
    pool.pop_back();
    cell->element().Visibility(mux::Visibility::Visible);
    return cell;
  }
  auto cell = std::make_shared<Cell>();
  cell->view = std::make_shared<ListCellView>();
  cell->view->list = sharedView();
  cell->type = type;
  cell->id = _nextCellId++;
  auto& state = listNative(*_native);
  state.content.Children().Append(cell->element());
  state.scroller.RegisterAnchorCandidate(cell->element());
  return cell;
}

void HybridListView::recycle(const std::shared_ptr<Cell>& cell) {
  cell->itemId.reset();
  cell->index.reset();
  cell->version.reset();
  cell->cross = -1;
  cell->explicitWidth.reset();
  cell->explicitHeight.reset();
  const auto element = cell->element();
  element.Opacity(1);
  element.Translation({0, 0, 0});
  element.Visibility(mux::Visibility::Collapsed);
  _pools[cell->type].push_back(cell);
}

void HybridListView::disposeCells() {
  auto content = listNative(*_native).content;
  auto scroller = _native->scroller;
  const auto remove = [&content, &scroller](const std::shared_ptr<Cell>& cell) {
    scroller.UnregisterAnchorCandidate(cell->element());
    uint32_t at = 0;
    if (content.Children().IndexOf(cell->element(), at)) {
      content.Children().RemoveAt(at);
    }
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

void HybridListView::placeCell(Cell& cell, size_t index) {
  double place[4];
  cellFrame(index, leadingPadding() + _extents->prefixSum(index), _extents->extent(index), place);
  const auto element = cell.element();
  if (cell.x != place[0] || element.Visibility() != mux::Visibility::Visible) {
    controls::Canvas::SetLeft(element, place[0]);
  }
  if (cell.y != place[1] || element.Visibility() != mux::Visibility::Visible) {
    controls::Canvas::SetTop(element, place[1]);
  }
  cell.x = place[0];
  cell.y = place[1];
  element.Visibility(mux::Visibility::Visible);
}

void HybridListView::cellFrame(size_t index, double main, double extent, double place[4]) const {
  if (_horizontal) {
    place[0] = main;
    place[1] = _padding.top;
    place[2] = extent;
    place[3] = _snapshot->height(index).value_or(_crossAxis);
  } else {
    place[0] = _padding.left;
    place[1] = main;
    place[2] = _snapshot->width(index).value_or(_crossAxis);
    place[3] = extent;
  }
}

// ------------------------------------------------------------------------------------------- Geometry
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
  const double length = leadingPadding() + _extents->total() + trailingPadding();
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
  const double start = _offset - leadingPadding();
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

std::optional<HybridListView::Range> HybridListView::visibleRange() const {
  if (_extents->count() == 0 || viewportLength() <= 0) {
    return std::nullopt;
  }
  const double start = _offset - leadingPadding();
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
  metrics.mounted = listNative(*_native).content.Children().Size();
  metrics.horizontal = _horizontal;
  auto scroller = _native->scroller;
  metrics.offset = _horizontal ? scroller.HorizontalOffset() : scroller.VerticalOffset();
  metrics.maxOffset = maxOffset();
  metrics.contentLength = _horizontal ? _contentWidth : _contentHeight;
  metrics.viewportLength = viewportLength();
  metrics.anchored = _anchorId.has_value();
  metrics.refreshing = _refreshing;
  const auto& state = listNative(*_native);
  metrics.refreshShown = state.ring != nullptr && state.ring.Visibility() == mux::Visibility::Visible && state.ring.IsActive();
  if (const auto visible = visibleRange()) {
    metrics.firstVisible = static_cast<int64_t>(visible->first);
    metrics.lastVisible = static_cast<int64_t>(visible->second);
    for (size_t index = visible->first; index <= visible->second; ++index) {
      const auto found = _active.find(index);
      if (found == _active.end()) {
        ++metrics.blank;
        continue;
      }
      const auto& cell = *found->second;
      const auto& size = cell.view->frame();
      const double expected = leadingPadding() + _extents->prefixSum(index);
      const double placed = _horizontal ? cell.x : cell.y;
      if (cell.element().Visibility() != mux::Visibility::Visible || size.width <= 0 || size.height <= 0 || std::abs(placed - expected) > 0.5) {
        ++metrics.blank;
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
  return listStats;
}

void HybridListView::resetSyncTiming() {
  listStats.syncs = 0;
  listStats.syncMicroseconds = 0;
  listStats.longestSyncMicroseconds = 0;
}

} // namespace margelo::nitro::renderer
