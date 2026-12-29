#include "NativeElement.hpp"
#include "ScrollFollow.hpp"
#include <NitroUIErrors/UncaughtErrorReporter.hpp>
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

/** What marks a list's content Canvas (markListContent). */
constexpr wchar_t kListContentTag[] = L"NitroListContent";
/** Marks a ScrollViewer the user may not scroll: its `panGestureRecognizer` is disabled. */
constexpr wchar_t kScrollDisabledTag[] = L"NitroScrollDisabled";

/**
 A scroll view's own ScrollViewer (its content is the view's panel) or a list's (its content is the marked Canvas), not
 one inside a control such as a text box.
 */
bool isScrollView(const controls::ScrollViewer& viewer) {
  const auto content = viewer.Content();
  if (content.try_as<winrt::NitroWin::NitroPanel>() != nullptr) {
    return true;
  }
  const auto canvas = content.try_as<controls::Canvas>();
  return canvas != nullptr && winrt::unbox_value_or<winrt::hstring>(canvas.Tag(), L"") == kListContentTag;
}

bool scrollDisabled(const controls::ScrollViewer& viewer) {
  return winrt::unbox_value_or<winrt::hstring>(viewer.Tag(), L"") == kScrollDisabledTag;
}

/** Whether a ScrollViewer around `element` scrolls along that axis. */
bool ancestorScrolls(const mux::DependencyObject& element, bool horizontal) {
  for (auto node = mux::Media::VisualTreeHelper::GetParent(element); node != nullptr; node = mux::Media::VisualTreeHelper::GetParent(node)) {
    if (const auto viewer = node.try_as<controls::ScrollViewer>(); viewer != nullptr && !scrollDisabled(viewer)) {
      if ((horizontal ? viewer.ScrollableWidth() : viewer.ScrollableHeight()) > 0.5) {
        return true;
      }
    }
  }
  return false;
}

/** The scroll views and lists inside `element` follow again: whether `element` scrolls along an axis changed. */
void followDescendants(const mux::DependencyObject& element) {
  const int32_t count = mux::Media::VisualTreeHelper::GetChildrenCount(element);
  for (int32_t index = 0; index < count; ++index) {
    const auto child = mux::Media::VisualTreeHelper::GetChild(element, index);
    if (const auto viewer = child.try_as<controls::ScrollViewer>(); viewer != nullptr && isScrollView(viewer)) {
      followContent(viewer);  // follows its own descendants if it changed
    } else {
      followDescendants(child);
    }
  }
}

} // namespace

void markListContent(const controls::Canvas& content) {
  content.Tag(winrt::box_value(winrt::hstring(kListContentTag)));
}

void focusScrollerOnPress(const controls::ScrollViewer& viewer, const mux::Input::PointerRoutedEventArgs& args) {
  if (args.Handled()) return;
  const auto root = viewer.XamlRoot();
  if (!root) return;
  // A desktop view can take focus without handling the press, so ancestor gestures still see it.
  // Only keep focus on the pressed branch. Clicking elsewhere should focus the scroller again.
  if (const auto focused = mux::Input::FocusManager::GetFocusedElement(root)) {
    for (auto node = args.OriginalSource().try_as<mux::DependencyObject>(); node && node != viewer;
         node = mux::Media::VisualTreeHelper::GetParent(node)) {
      if (node == focused) return;
    }
  }
  viewer.Focus(mux::FocusState::Pointer);
}

/**
 An axis scrolls when the content is larger than the view along it, as UIScrollView does (a list's too). An axis with
 nothing to scroll does not take touch drags when no scroll view around this one scrolls along it: the content's
 manipulation along that axis is the app's, not Direct Manipulation's, so the pointer stays with a pan recognizer around
 the scroll view (a sideways drag in a vertical list), as on iOS. When a scroll view around it does scroll along that
 axis, the drag is Direct Manipulation's, which chains it to that one (a vertical drag on a carousel in a feed scrolls
 the feed).
 */
void followContent(const controls::ScrollViewer& viewer) {
  const bool enabled = !scrollDisabled(viewer);
  const bool horizontal = enabled && viewer.ScrollableWidth() > 0.5;
  const bool vertical = enabled && viewer.ScrollableHeight() > 0.5;
  const auto mode = [](bool scrolls) { return scrolls ? controls::ScrollMode::Enabled : controls::ScrollMode::Disabled; };
  const bool changed = viewer.HorizontalScrollMode() != mode(horizontal) || viewer.VerticalScrollMode() != mode(vertical);
  viewer.HorizontalScrollMode(mode(horizontal));
  viewer.VerticalScrollMode(mode(vertical));
  if (const auto content = viewer.Content().try_as<mux::UIElement>()) {
    using mux::Input::ManipulationModes;
    auto modes = ManipulationModes::System;
    if (horizontal != vertical && !ancestorScrolls(viewer, !horizontal)) {
      modes = modes | (horizontal ? ManipulationModes::TranslateY : ManipulationModes::TranslateX);
    }
    content.ManipulationMode(modes);
    if (changed) {
      followDescendants(content);
    }
  }
}

HybridScrollView::HybridScrollView() : WinView(Kind::Scroll) {
  auto scroller = _native->scroller;
  // Each axis follows the content's size, and touch drags follow the scroll views around this one (followContent);
  // no pinch zoom. The callbacks take the sender: the ScrollViewer keeps them, and must not keep itself alive.
  scroller.ZoomMode(controls::ZoomMode::Disabled);
  const auto follow = [](const mux::DependencyObject& sender, const mux::DependencyProperty&) {
    if (const auto viewer = sender.try_as<controls::ScrollViewer>()) {
      followContent(viewer);
    }
  };
  scroller.RegisterPropertyChangedCallback(controls::ScrollViewer::ScrollableWidthProperty(), follow);
  scroller.RegisterPropertyChangedCallback(controls::ScrollViewer::ScrollableHeightProperty(), follow);
  // In the tree (again): the scroll views around it may differ.
  scroller.Loaded([](const winrt::Windows::Foundation::IInspectable& sender, const mux::RoutedEventArgs&) {
    if (const auto viewer = sender.try_as<controls::ScrollViewer>()) {
      followContent(viewer);
    }
  });
  followContent(scroller);
  // A tab stop, so the keyboard (arrows, Page Up/Down, Home/End, Space) scrolls it once it has focus.
  scroller.IsTabStop(true);
  // Hit-testable everywhere, so the wheel and touch pan it over empty space between children too.
  scroller.Background(mux::Media::SolidColorBrush(winrt::Microsoft::UI::Colors::Transparent()));
  updateScrollBars();
}

std::shared_ptr<HybridGestureRecognizerSpec> HybridScrollView::getPanGestureRecognizer() {
  if (_scrollPan == nullptr) {
    std::weak_ptr<WinView> weak = sharedView();
    _scrollPan = std::make_shared<HybridScrollPanGestureRecognizer>([weak](bool enabled) {
      if (auto self = weak.lock()) {
        const auto scroller = self->native().scroller;
        scroller.Tag(enabled ? nullptr : winrt::box_value(winrt::hstring(kScrollDisabledTag)));
        followContent(scroller);
      }
    });
  }
  return _scrollPan;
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
  handlers->pressed = _native->scroller.PointerPressed(winrt::auto_revoke, [weak](auto&&, mux::Input::PointerRoutedEventArgs const& args) {
    if (auto self = weak.lock()) {
      focusScrollerOnPress(self->native().scroller, args);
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
    nitroui::UncaughtErrorReporter::report(ErrorSource::UICallback, std::current_exception());
  }
}

} // namespace margelo::nitro::renderer
