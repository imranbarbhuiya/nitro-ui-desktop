#include "Attachment.hpp"
#include "NativeWindow.hpp"
#include <NitroUIErrors/UncaughtErrorReporter.hpp>
#include <NitroModules/WindowsUIThread.hpp>
#include <winrt/Windows.System.h>
#include <cmath>
#include <stdexcept>
#include <utility>

namespace margelo::nitro::desktop {
namespace mux = winrt::Microsoft::UI::Xaml;
namespace input = winrt::Microsoft::UI::Input;
namespace wf = winrt::Windows::Foundation;
using PointerArgs = mux::Input::PointerRoutedEventArgs;
using Tooltips = mux::Controls::ToolTipService;

namespace {

input::InputCursor cursorFor(CursorStyle style) {
  using Shape = input::InputSystemCursorShape;
  using Cursor = input::InputSystemCursor;
  switch (style) {
    case CursorStyle::DEFAULT: return nullptr;
    case CursorStyle::POINTER:
    case CursorStyle::GRAB: return Cursor::Create(Shape::Hand);
    case CursorStyle::GRABBING: return Cursor::Create(Shape::SizeAll);
    case CursorStyle::TEXT: return Cursor::Create(Shape::IBeam);
    case CursorStyle::CROSSHAIR: return Cursor::Create(Shape::Cross);
    case CursorStyle::NOTALLOWED: return Cursor::Create(Shape::UniversalNo);
    case CursorStyle::RESIZELEFTRIGHT: return Cursor::Create(Shape::SizeWestEast);
    case CursorStyle::RESIZEUPDOWN: return Cursor::Create(Shape::SizeNorthSouth);
    case CursorStyle::COPY: throw std::invalid_argument("Windows only shows the copy cursor during a drag.");
  }
  throw std::invalid_argument("Unknown desktop cursor.");
}

void setCursor(renderer::NativeElement& native, const input::InputCursor& cursor) {
  if (native.panel) {
    winrt::get_self<winrt::NitroWin::implementation::NitroPanel>(native.panel)->setInteractionCursor(cursor);
  }
  // Labels, images and text fields use a plain Grid, and a scroll view wraps its content panel.
  if (native.element != native.panel) native.element.as<mux::IUIElementProtected>().ProtectedCursor(cursor);
}

} // namespace

struct AttachmentPointer {
  std::weak_ptr<renderer::WinView> view;
  wf::IInspectable pressed{nullptr}, entered{nullptr}, exited{nullptr}, moved{nullptr};
  wf::IInspectable ended{nullptr};
  mux::FrameworkElement::Unloaded_revoker unloaded;
  std::optional<int64_t> visibility, hitTesting;
  wf::IInspectable previousTooltip{nullptr};
  bool hasTooltip = false;
  bool hasCursor = false;
  bool hovering = false;
  std::optional<uint32_t> focusPointer;
  wf::Point hoverPoint{};
  uint64_t lastTime = 0;
  wf::Point lastPoint{};
  PointerButton lastButton = PointerButton::LEFT;
  unsigned clicks = 0;

  explicit AttachmentPointer(const std::shared_ptr<renderer::WinView>& target) : view(target) {
    target->retainHitTestSurface();
  }

  ~AttachmentPointer() {
    const auto target = view.lock();
    if (!target) return;
    try {
      auto& native = target->native();
      const auto element = native.element;
      if (visibility) element.UnregisterPropertyChangedCallback(mux::UIElement::VisibilityProperty(), *visibility);
      if (hitTesting) element.UnregisterPropertyChangedCallback(mux::UIElement::IsHitTestVisibleProperty(), *hitTesting);
      if (pressed) element.RemoveHandler(mux::UIElement::PointerPressedEvent(), pressed);
      if (ended) {
        element.RemoveHandler(mux::UIElement::PointerReleasedEvent(), ended);
        element.RemoveHandler(mux::UIElement::PointerCanceledEvent(), ended);
      }
      if (entered) element.RemoveHandler(mux::UIElement::PointerEnteredEvent(), entered);
      if (exited) element.RemoveHandler(mux::UIElement::PointerExitedEvent(), exited);
      if (moved) element.RemoveHandler(mux::UIElement::PointerMovedEvent(), moved);
      if (hasTooltip) Tooltips::SetToolTip(element, previousTooltip);
      if (hasCursor) setCursor(native, nullptr);
    } catch (...) {
      nitroui::UncaughtErrorReporter::report(ErrorSource::UICallback, std::current_exception());
    }
    try {
      target->releaseHitTestSurface();
    } catch (...) {
      nitroui::UncaughtErrorReporter::report(ErrorSource::UICallback, std::current_exception());
    }
  }

  // PointerPressed has no click count. Compare consecutive presses in window DIPs using the
  // system's double-click interval and rectangle (scaled from their 96 DPI values).
  unsigned clickCount(const input::PointerPoint& point, PointerButton button) {
    const auto position = point.Position();
    const auto time = point.Timestamp();
    const bool consecutive = lastButton == button && time - lastTime <= 1000ULL * GetDoubleClickTime() &&
        std::abs(position.X - lastPoint.X) * 2 <= GetSystemMetricsForDpi(SM_CXDOUBLECLK, 96) &&
        std::abs(position.Y - lastPoint.Y) * 2 <= GetSystemMetricsForDpi(SM_CYDOUBLECLK, 96);
    clicks = consecutive ? clicks + 1 : 1;
    lastTime = time;
    lastPoint = position;
    lastButton = button;
    return clicks;
  }
};

bool ViewAttachmentState::ownsPress(const mux::DependencyObject& source) const {
  const auto target = view.lock();
  if (!target || detached || !target->getIsUserInteractionEnabled()) return false;
  const auto& native = target->native();
  // Let interactive descendants and the controls inside scroll and text input views keep the press.
  // A label's text and an image are content of the attached view itself.
  return source && (source == native.element || source == native.surface || source == native.panel ||
                    source == native.text || source == native.image);
}

namespace {

void press(ViewAttachmentState& state, const mux::FrameworkElement& element, const PointerArgs& args) {
  const auto point = args.GetCurrentPoint(nullptr);
  const auto kind = point.Properties().PointerUpdateKind();
  using Kind = input::PointerUpdateKind;
  const bool touch = args.Pointer().PointerDeviceType() == input::PointerDeviceType::Touch;
  state.pointerState->focusPointer.reset();
  if (touch || kind == Kind::LeftButtonPressed) {
    const bool owned = state.ownsPress(args.OriginalSource().try_as<mux::DependencyObject>());
    state.dragPress = owned && state.dragSource.has_value();
    state.pointerState->clicks = 0;
    if (owned && !touch && state.focus(true)) state.pointerState->focusPointer = args.Pointer().PointerId();
    return;
  }
  state.dragPress = false;
  if (kind != Kind::RightButtonPressed && kind != Kind::MiddleButtonPressed) return;
  const bool right = kind == Kind::RightButtonPressed;
  const auto listener = right ? state.onSecondaryClick : state.onMiddleClick;
  if (!listener) return;
  const auto local = args.GetCurrentPoint(element).Position();
  const auto window = point.Position();
  const auto button = right ? PointerButton::RIGHT : PointerButton::MIDDLE;
  const auto count = state.pointerState->clickCount(point, button);
  using Modifiers = winrt::Windows::System::VirtualKeyModifiers;
  const auto has = [keys = args.KeyModifiers()](Modifiers mask) { return (keys & mask) != Modifiers::None; };
  listener->callSync(DesktopPointerEvent(local.X, local.Y, window.X, window.Y, button, count, has(Modifiers::Shift),
                                         has(Modifiers::Control), has(Modifiers::Menu), has(Modifiers::Windows)));
}

// WinUI can replay each window's last mouse point on a layout change. The windows share
// one mouse, so a replay from another window can undo a more recent enter. Keep equal
// timestamps: a view can move under a stationary mouse. Never discard direct input.
bool staleMouseReplay(const PointerArgs& args, const input::PointerPoint& point) {
  if (args.Pointer().PointerDeviceType() != input::PointerDeviceType::Mouse) return false;
  static thread_local uint64_t latest = 0;
  const auto time = point.Timestamp();
  if (time < latest) return args.IsGenerated();
  latest = time;
  return false;
}

void move(ViewAttachmentState& state, const mux::FrameworkElement& element, const PointerArgs& args) {
  if (!state.onPointerMove && !state.onHoverChange) return;
  const auto point = args.GetCurrentPoint(element);
  if (staleMouseReplay(args, point)) return;
  const auto local = point.Position();
  state.pointerState->hoverPoint = local;
  if (auto listener = state.onPointerMove) listener->callSync(local.X, local.Y);
}

void hover(ViewAttachmentState& state, wf::Point local, bool entered) {
  if (std::exchange(state.pointerState->hovering, entered) == entered) return;
  state.pointerState->hoverPoint = local;
  if (auto listener = state.onHoverChange) listener->callSync(entered, local.X, local.Y);
}

bool acceptsPointer(const mux::FrameworkElement& element) {
  return element.Visibility() == mux::Visibility::Visible && element.IsHitTestVisible();
}

} // namespace

// WinUI sends no pointer events during a drag, and may not send PointerExited after one that ends outside the view.
void ViewAttachmentState::settleHover() {
  const auto target = view.lock();
  if (!target || detached || !pointerState || !pointerState->hovering) return;
  const auto& element = target->native().element;
  const auto hwnd = renderer::windowForRoot(element.XamlRoot());
  POINT cursor{};
  if (!hwnd || !GetCursorPos(&cursor) || !ScreenToClient(hwnd, &cursor)) return;
  const auto scale = static_cast<float>(element.XamlRoot().RasterizationScale());
  const auto point = element.TransformToVisual(nullptr).Inverse().TransformPoint({cursor.x / scale, cursor.y / scale});
  if (point.X < 0 || point.Y < 0 || point.X >= element.ActualWidth() || point.Y >= element.ActualHeight()) hover(*this, point, false);
}

void ViewAttachmentState::installPointer() {
  const auto target = view.lock();
  if (!target) return;
  pointerState = std::make_shared<AttachmentPointer>(target);
  const auto element = target->native().element;
  const auto listen = [weak = weak_from_this(), element](const mux::RoutedEvent& event, auto action, bool includeTouch = false) {
    auto handler = winrt::box_value(mux::Input::PointerEventHandler([weak, action, includeTouch](auto&&, const PointerArgs& args) {
      try {
        const auto state = weak.lock();
        if (!state || state->detached || (!includeTouch && args.Pointer().PointerDeviceType() == input::PointerDeviceType::Touch)) return;
        if (const auto view = state->view.lock()) action(*state, view->native().element, args);
      } catch (...) {
        nitroui::UncaughtErrorReporter::report(ErrorSource::UICallback, std::current_exception());
      }
    }));
    // Also observe events a child or tap gesture handled. Leave pointer capture to them.
    element.AddHandler(event, handler, true);
    return handler;
  };
  // A touch can initiate a WinUI drag, but must never reuse a previous mouse press or synthesize hover.
  pointerState->pressed = listen(mux::UIElement::PointerPressedEvent(), press, true);
  pointerState->ended = listen(mux::UIElement::PointerReleasedEvent(), [](auto& state, auto&&, const PointerArgs& args) {
    state.dragPress = false;
    // A ScrollViewer (including the window's root scroller) can take focus on release.
    // Leave the press available to ancestor gestures and claim only our own focused release.
    if (state.pointerState->focusPointer != args.Pointer().PointerId()) return;
    state.pointerState->focusPointer.reset();
    if (args.GetCurrentPoint(nullptr).Properties().PointerUpdateKind() == input::PointerUpdateKind::LeftButtonReleased &&
        state.isFocused()) args.Handled(true);
  }, true);
  element.AddHandler(mux::UIElement::PointerCanceledEvent(), pointerState->ended, true);
  pointerState->moved = listen(mux::UIElement::PointerMovedEvent(), move);
  pointerState->entered = listen(mux::UIElement::PointerEnteredEvent(), [](auto& state, auto& element, auto& args) {
    // Don't re-enter on a queued sample while XAML is removing this view from hit testing.
    if (!acceptsPointer(element)) return;
    const auto point = args.GetCurrentPoint(element);
    if (!staleMouseReplay(args, point)) hover(state, point.Position(), true);
  });
  pointerState->exited = listen(mux::UIElement::PointerExitedEvent(), [](auto& state, auto& element, auto& args) {
    const auto point = args.GetCurrentPoint(element);
    if (!staleMouseReplay(args, point)) hover(state, point.Position(), false);
  });
  // The view can disappear without another pointer sample. Balance a previous enter once,
  // even when WinUI sends PointerExited as well.
  const auto clear = [weak = weak_from_this()] {
    if (const auto state = weak.lock(); state && !state->detached) {
      state->dragPress = false;
      state->pointerState->focusPointer.reset();
      try {
        hover(*state, state->pointerState->hoverPoint, false);
      } catch (...) {
        nitroui::UncaughtErrorReporter::report(ErrorSource::UICallback, std::current_exception());
      }
    }
  };
  pointerState->unloaded = element.Unloaded(winrt::auto_revoke, [clear](const wf::IInspectable& sender, auto&&) {
    if (!renderer::SheetHost::inWindow(sender.as<mux::FrameworkElement>())) clear();
  });
  const auto changed = [weak = weak_from_this(), clear](const mux::DependencyObject&, auto&&) {
    // setHidden and interaction changes can run during a React commit. Wait for it to finish.
    const auto state = weak.lock();
    if (!state || state->detached || (!state->pointerState->hovering && !state->dragPress && !state->pointerState->focusPointer)) return;
    windows::enqueueOnUIThread([weak, clear] {
      const auto state = weak.lock();
      if (!state || state->detached) return;
      if (const auto view = state->view.lock()) {
        const auto& element = view->native().element;
        if (!acceptsPointer(element)) clear();
      }
    });
  };
  pointerState->visibility = element.RegisterPropertyChangedCallback(mux::UIElement::VisibilityProperty(), changed);
  pointerState->hitTesting = element.RegisterPropertyChangedCallback(mux::UIElement::IsHitTestVisibleProperty(), changed);
}

void ViewAttachmentState::updateCursor(CursorStyle style) {
  const auto target = view.lock();
  if (!target || detached) return;
  setCursor(target->native(), cursorFor(style));
  pointerState->hasCursor = style != CursorStyle::DEFAULT;
}

void ViewAttachmentState::updateTooltip() {
  const auto target = view.lock();
  if (!target || detached) return;
  const auto element = target->native().element;
  if (tooltip) {
    if (!pointerState->hasTooltip) pointerState->previousTooltip = Tooltips::GetToolTip(element);
    Tooltips::SetToolTip(element, winrt::box_value(winrt::to_hstring(*tooltip)));
    pointerState->hasTooltip = true;
  } else if (pointerState->hasTooltip) {
    Tooltips::SetToolTip(element, pointerState->previousTooltip);
    pointerState->hasTooltip = false;
    pointerState->previousTooltip = nullptr;
  }
}

} // namespace margelo::nitro::desktop
