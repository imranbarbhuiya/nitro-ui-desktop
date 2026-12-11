#include "NativeElement.hpp"
#include <NitroModules/GlobalErrorHandler.hpp>
#include <NitroUIRenderer/HybridScrollView.hpp>
#include <NitroUIRenderer/HybridScrollViewContent.hpp>

namespace margelo::nitro::renderer {

namespace controls = mux::Controls;

namespace {

/** The ScrollViewer's event registrations, released with the rest of the XAML on the UI thread. */
struct ScrollHandlers {
  controls::ScrollViewer::ViewChanged_revoker viewChanged;
  mux::UIElement::PointerPressed_revoker pressed;
};

} // namespace

HybridScrollView::HybridScrollView() : WinView(Kind::Scroll) {
  auto scroller = _native->scroller;
  // An axis scrolls when the content is larger than the view along it, as UIScrollView does; no pinch zoom. An axis
  // with nothing to scroll does not take touch drags: along it the content's manipulation is the app's, not Direct
  // Manipulation's, so the pointer stays with a pan recognizer around the scroll view (a sideways drag in a vertical
  // list), as on iOS.
  scroller.ZoomMode(controls::ZoomMode::Disabled);
  const auto follow = [](const mux::DependencyObject& sender, const mux::DependencyProperty&) {
    const auto viewer = sender.try_as<controls::ScrollViewer>();
    if (viewer == nullptr) {
      return;
    }
    const bool horizontal = viewer.ScrollableWidth() > 0.5;
    const bool vertical = viewer.ScrollableHeight() > 0.5;
    viewer.HorizontalScrollMode(horizontal ? controls::ScrollMode::Enabled : controls::ScrollMode::Disabled);
    viewer.VerticalScrollMode(vertical ? controls::ScrollMode::Enabled : controls::ScrollMode::Disabled);
    if (const auto content = viewer.Content().try_as<mux::UIElement>()) {
      using mux::Input::ManipulationModes;
      auto modes = ManipulationModes::System;
      if (horizontal != vertical) {
        modes = modes | (horizontal ? ManipulationModes::TranslateY : ManipulationModes::TranslateX);
      }
      content.ManipulationMode(modes);
    }
  };
  // The sender, not a capture: the ScrollViewer keeps the callbacks, and must not keep itself alive.
  scroller.RegisterPropertyChangedCallback(controls::ScrollViewer::ScrollableWidthProperty(), follow);
  scroller.RegisterPropertyChangedCallback(controls::ScrollViewer::ScrollableHeightProperty(), follow);
  follow(scroller, nullptr);
  // A tab stop, so the keyboard (arrows, Page Up/Down, Home/End, Space) scrolls it once it has focus.
  scroller.IsTabStop(true);
  // Hit-testable everywhere, so the wheel and touch pan it over empty space between children too.
  scroller.Background(mux::Media::SolidColorBrush(winrt::Microsoft::UI::Colors::Transparent()));
  updateScrollBars();
}

void HybridScrollView::updateScrollBars() {
  // Hidden keeps the axis scrollable without its indicator, like showsVerticalScrollIndicator = false; Auto shows
  // WinUI's overlay indicators while the content is larger than the view.
  const auto visibility = [](bool shows) { return shows ? controls::ScrollBarVisibility::Auto : controls::ScrollBarVisibility::Hidden; };
  _native->scroller.VerticalScrollBarVisibility(visibility(_showsVertical));
  _native->scroller.HorizontalScrollBarVisibility(visibility(_showsHorizontal));
}

void HybridScrollView::setShowsVerticalScrollIndicator(bool shows) {
  _showsVertical = shows;
  updateScrollBars();
}

void HybridScrollView::setShowsHorizontalScrollIndicator(bool shows) {
  _showsHorizontal = shows;
  updateScrollBars();
}

void HybridScrollView::setOnScroll(const std::optional<OnScroll>& callback) {
  _onScroll = callback;
  attachHandlers();
}

void HybridScrollView::frameChanged() {
  attachHandlers();
}

void HybridScrollView::attachHandlers() {
  if (_native->extension != nullptr) {
    return;
  }
  auto handlers = std::make_shared<ScrollHandlers>();
  // Weak: a view finalized on another thread keeps its XAML until the UI thread releases it, and must not be revived.
  std::weak_ptr<WinView> weak = sharedView();
  handlers->viewChanged = _native->scroller.ViewChanged(winrt::auto_revoke, [weak](auto&&, auto&&) {
    if (auto self = std::dynamic_pointer_cast<HybridScrollView>(weak.lock())) {
      self->viewChanged();
    }
  });
  // A click on the scroll view (not on a control or a tappable view inside it, which handle the press themselves) gives
  // it keyboard focus, as a browser's scrollable area does. Pointer focus draws no focus rectangle.
  handlers->pressed = _native->scroller.PointerPressed(winrt::auto_revoke, [weak](auto&&, mux::Input::PointerRoutedEventArgs const& args) {
    if (args.Handled()) {
      return;
    }
    if (auto self = weak.lock()) {
      self->native().scroller.Focus(mux::FocusState::Pointer);
    }
  });
  _native->extension = std::move(handlers);
}

void HybridScrollView::viewChanged() {
  const double x = _native->scroller.HorizontalOffset();
  const double y = _native->scroller.VerticalOffset();
  if (x == _lastX && y == _lastY) {
    return;
  }
  _lastX = x;
  _lastY = y;
  if (!_onScroll.has_value()) {
    return;
  }
  // Copied: the callback may replace or remove itself.
  auto callback = *_onScroll;
  try {
    callback.callSync(ScrollEvent(Point(x, y)));
  } catch (...) {
    // A throwing JS handler must not unwind into XAML's event dispatch.
    GlobalErrorHandler::reportError(ErrorSource::UICallback, std::current_exception());
  }
}

} // namespace margelo::nitro::renderer
