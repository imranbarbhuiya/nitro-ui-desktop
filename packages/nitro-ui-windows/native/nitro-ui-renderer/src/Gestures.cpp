#include "Gestures.hpp"
#include <NitroUIErrors/UncaughtErrorReporter.hpp>
#include <NitroModules/WindowsUIThread.hpp>
#include <NitroUIRenderer/HybridLongPressGestureRecognizer.hpp>
#include <NitroUIRenderer/HybridPanGestureRecognizer.hpp>
#include <NitroUIRenderer/HybridTapGestureRecognizer.hpp>
#include <NitroUIRenderer/WinView.hpp>
#include <algorithm>
#include <chrono>
#include <cmath>
#include <limits>
#include <optional>
#include <stdexcept>
#include <string>
#include <unordered_map>
#include <vector>

namespace margelo::nitro::renderer {

namespace wf = winrt::Windows::Foundation;
namespace input = mux::Input;
using State = GestureRecognizerState;
using winrt::Microsoft::UI::Input::PointerDeviceType;
using winrt::Microsoft::UI::Input::PointerPoint;
using winrt::Microsoft::UI::Input::PointerUpdateKind;

namespace {

/** Movement before a pan begins, like UIKit's pan hysteresis. */
constexpr double kPanBeginDistance = 10;
/** How far apart two touch or pen taps may land and still make a double tap. */
constexpr double kTouchTapDistance = 12;
/** A pointer resting this long before it lifts ends the pan with no velocity. */
constexpr uint64_t kRestMicroseconds = 100'000;
/** The pan's velocity is the centroid's over this much of the latest movement (PointerPoint timestamps, microseconds). */
constexpr uint64_t kVelocityWindow = 100'000;
/**
 How far the contacts may stray and the release still be a tap. UIKit's tap recognizer has a tolerance of its own that
 is not public API (45 points, its private allowableMovement); this uses the same.
 */
constexpr double kTapMovement = 45;
/** The longest a long-press timer is armed for at once: it re-arms when it fires early. */
constexpr double kLongestTimerMs = 24.0 * 3600 * 1000;

double nowMs() {
  return std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now().time_since_epoch()).count();
}

double distance(wf::Point a, wf::Point b) {
  return std::hypot(static_cast<double>(a.X) - b.X, static_cast<double>(a.Y) - b.Y);
}

void report() {
  nitroui::UncaughtErrorReporter::report(ErrorSource::UICallback, std::current_exception());
}

/**
 The views tracking a pointer's press, innermost first, the gestures that claimed it, and the press's input frame
 (every view the press reaches sees the same one). UI thread only.
 */
struct PointerSession {
  std::vector<std::weak_ptr<WinGestureRecognizer>> claims;
  std::vector<std::weak_ptr<WinView>> views;
  uint32_t frame = 0;
  /** The view that captured the pointer, and the pointer, to capture it again after that view moved in the tree. */
  std::weak_ptr<WinView> capturer;
  input::Pointer pointer{nullptr};
};

/** How many view removals are under way (see GestureTracker::Removal). */
int removals = 0;

std::unordered_map<uint32_t, PointerSession>& sessions() {
  static std::unordered_map<uint32_t, PointerSession> map;
  return map;
}

/** A recognized tap that requires the failure of `waitsFor`. UI thread only. */
struct PendingTap {
  std::shared_ptr<HybridTapGestureRecognizer> tap;
  std::weak_ptr<WinView> view;
  /** Each gesture with the run of taps its view was in. */
  std::vector<std::pair<std::weak_ptr<WinGestureRecognizer>, uint64_t>> waitsFor;
};

std::vector<PendingTap>& pendingTaps() {
  static std::vector<PendingTap> taps;
  return taps;
}

/** The JS callback's answer, or false when there is none or it throws. */
template <typename Relation, typename Self>
bool askRelation(const std::optional<Relation>& relation, const std::shared_ptr<Self>& self, const std::shared_ptr<WinGestureRecognizer>& other) {
  if (!relation.has_value()) {
    return false;
  }
  try {
    return relation->callSync(self, std::static_pointer_cast<HybridGestureRecognizerSpec>(other));
  } catch (...) {
    report();
    return false;
  }
}

/** The vector from (x0, y0) to (x1, y1), window points, in `view`'s coordinates (through its transforms). */
Point vectorIn(const std::shared_ptr<HybridViewSpec>& view, double x0, double y0, double x1, double y1) {
  if (auto win = std::dynamic_pointer_cast<WinView>(view)) {
    try {
      const auto toView = win->native().element.TransformToVisual(nullptr).Inverse();
      if (toView != nullptr) {
        const auto a = toView.TransformPoint({static_cast<float>(x0), static_cast<float>(y0)});
        const auto b = toView.TransformPoint({static_cast<float>(x1), static_cast<float>(y1)});
        return Point(static_cast<double>(b.X) - a.X, static_cast<double>(b.Y) - a.Y);
      }
    } catch (const winrt::hresult_error&) {
      // Not in a window (or not invertible): window coordinates are the best answer.
    }
  }
  return Point(x1 - x0, y1 - y0);
}

} // namespace

// ------------------------------------------------------------------------------------------- recognizers
double WinGestureRecognizer::checked(double value, double minimum, const char* name, double previous) {
  if (std::isnan(value)) {
    try {
      throw std::invalid_argument(std::string(name) + " must be a number, got NaN.");
    } catch (...) {
      report();
    }
    return previous;
  }
  return std::max(value, minimum);
}

Point WinGestureRecognizer::location(const std::shared_ptr<HybridViewSpec>& inView) {
  if (!_pointer.has_value()) {
    return Point(0, 0);
  }
  const auto [x, y] = *_pointer;
  if (auto win = std::dynamic_pointer_cast<WinView>(inView)) {
    try {
      const auto toView = win->native().element.TransformToVisual(nullptr).Inverse();
      if (toView != nullptr) {
        const auto point = toView.TransformPoint({static_cast<float>(x), static_cast<float>(y)});
        return Point(point.X, point.Y);
      }
    } catch (const winrt::hresult_error&) {
      // Not in a window (or not invertible): window coordinates are the best answer.
    }
  }
  return Point(x, y);
}

bool HybridTapGestureRecognizer::allowsBegin(const std::shared_ptr<WinView>& view) {
  if (!_shouldBegin.has_value()) {
    return true;
  }
  return _shouldBegin->callSync(std::dynamic_pointer_cast<HybridTapGestureRecognizerSpec>(shared_from_this()), view);
}

bool HybridTapGestureRecognizer::relates(GestureRelationKind kind, const std::shared_ptr<WinGestureRecognizer>& other) {
  const auto& relation = kind == GestureRelationKind::RecognizeSimultaneously ? _simultaneously
                         : kind == GestureRelationKind::RequireFailure      ? _requireFailure
                                                                            : _requiredToFail;
  return askRelation(relation, std::dynamic_pointer_cast<HybridTapGestureRecognizerSpec>(shared_from_this()), other);
}

void HybridTapGestureRecognizer::notify(const std::shared_ptr<WinView>& view) {
  if (_onTap.has_value()) {
    _onTap->callSync(std::dynamic_pointer_cast<HybridTapGestureRecognizerSpec>(shared_from_this()), view);
  }
}

bool HybridTapGestureRecognizer::fire(const std::shared_ptr<WinView>& view) {
  if (!allowsBegin(view)) {
    // Declined: nothing fires, and the recognizer is ready for the next tap.
    return false;
  }
  struct Reset {
    GestureRecognizerState& state;
    ~Reset() {
      state = GestureRecognizerState::POSSIBLE;
    }
  } reset{_state};
  _state = GestureRecognizerState::ENDED;
  notify(view);
  return true;
}

bool HybridLongPressGestureRecognizer::allowsBegin(const std::shared_ptr<WinView>& view) {
  if (!_shouldBegin.has_value()) {
    return true;
  }
  return _shouldBegin->callSync(std::dynamic_pointer_cast<HybridLongPressGestureRecognizerSpec>(shared_from_this()), view);
}

bool HybridLongPressGestureRecognizer::relates(GestureRelationKind kind, const std::shared_ptr<WinGestureRecognizer>& other) {
  const auto& relation = kind == GestureRelationKind::RecognizeSimultaneously ? _simultaneously
                         : kind == GestureRelationKind::RequireFailure      ? _requireFailure
                                                                            : _requiredToFail;
  return askRelation(relation, std::dynamic_pointer_cast<HybridLongPressGestureRecognizerSpec>(shared_from_this()), other);
}

void HybridLongPressGestureRecognizer::notify(const std::shared_ptr<WinView>& view) {
  if (_onLongPress.has_value()) {
    _onLongPress->callSync(std::dynamic_pointer_cast<HybridLongPressGestureRecognizerSpec>(shared_from_this()), view);
  }
}

bool HybridPanGestureRecognizer::allowsBegin(const std::shared_ptr<WinView>& view) {
  if (!_shouldBegin.has_value()) {
    return true;
  }
  return _shouldBegin->callSync(std::dynamic_pointer_cast<HybridPanGestureRecognizerSpec>(shared_from_this()), view);
}

bool HybridPanGestureRecognizer::relates(GestureRelationKind kind, const std::shared_ptr<WinGestureRecognizer>& other) {
  const auto& relation = kind == GestureRelationKind::RecognizeSimultaneously ? _simultaneously
                         : kind == GestureRelationKind::RequireFailure      ? _requireFailure
                                                                            : _requiredToFail;
  return askRelation(relation, std::dynamic_pointer_cast<HybridPanGestureRecognizerSpec>(shared_from_this()), other);
}

void HybridPanGestureRecognizer::notify(const std::shared_ptr<WinView>& view) {
  if (_onPan.has_value()) {
    _onPan->callSync(std::dynamic_pointer_cast<HybridPanGestureRecognizerSpec>(shared_from_this()), view);
  }
}

Point HybridPanGestureRecognizer::translation(const std::shared_ptr<HybridViewSpec>& inParent) {
  return vectorIn(inParent, _startX, _startY, _currentX, _currentY);
}

Point HybridPanGestureRecognizer::velocity(const std::shared_ptr<HybridViewSpec>& inParent) {
  return vectorIn(inParent, _startX, _startY, _startX + _velocityX, _startY + _velocityY);
}

// ------------------------------------------------------------------------------------------- view
bool WinView::hasGestures() const {
  return !_taps.empty() || !_longPresses.empty() || !_pans.empty();
}

std::vector<std::shared_ptr<WinGestureRecognizer>> WinView::recognizers() const {
  std::vector<std::shared_ptr<WinGestureRecognizer>> result;
  result.insert(result.end(), _taps.begin(), _taps.end());
  result.insert(result.end(), _longPresses.begin(), _longPresses.end());
  result.insert(result.end(), _pans.begin(), _pans.end());
  return result;
}

// ------------------------------------------------------------------------------------------- tracker
GestureTracker::~GestureTracker() {
  if (timer != nullptr) {
    timer.Stop();
  }
  if (element != nullptr) {
    element.RemoveHandler(mux::UIElement::PointerPressedEvent(), pressedHandler);
    element.RemoveHandler(mux::UIElement::PointerMovedEvent(), movedHandler);
    element.RemoveHandler(mux::UIElement::PointerReleasedEvent(), releasedHandler);
    element.RemoveHandler(mux::UIElement::PointerCaptureLostEvent(), lostHandler);
    element.RemoveHandler(mux::UIElement::PointerCanceledEvent(), canceledHandler);
  }
}

void GestureTracker::attach(WinView& view) {
  auto& native = *view._native;
  if (native.gestures != nullptr) {
    return;
  }
  auto tracker = std::make_shared<GestureTracker>();
  tracker->element = native.element;
  // Weak: a view finalized on another thread keeps its XAML until the UI thread releases it, and must not be revived.
  std::weak_ptr<WinView> weak = view.sharedView();
  const auto handler = [weak](void (*method)(WinView&, const input::PointerRoutedEventArgs&)) {
    return winrt::box_value(input::PointerEventHandler([weak, method](const wf::IInspectable&, const input::PointerRoutedEventArgs& args) {
      // Strong for the call: JS may drop the view from one of its callbacks.
      if (auto self = weak.lock(); self != nullptr && self->_native->gestures != nullptr) {
        try {
          method(*self, args);
        } catch (...) {
          // Nothing unwinds into XAML's event dispatch.
          report();
        }
      }
    }));
  };
  tracker->pressedHandler = handler(&GestureTracker::pressed);
  tracker->movedHandler = handler(&GestureTracker::moved);
  tracker->releasedHandler = handler(&GestureTracker::released);
  tracker->lostHandler = handler(&GestureTracker::lost);
  tracker->canceledHandler = handler(&GestureTracker::canceled);
  // handledEventsToo: an ancestor still follows a press a descendant (a tappable child, a control) took.
  auto element = tracker->element;
  element.AddHandler(mux::UIElement::PointerPressedEvent(), tracker->pressedHandler, true);
  element.AddHandler(mux::UIElement::PointerMovedEvent(), tracker->movedHandler, true);
  element.AddHandler(mux::UIElement::PointerReleasedEvent(), tracker->releasedHandler, true);
  element.AddHandler(mux::UIElement::PointerCaptureLostEvent(), tracker->lostHandler, true);
  element.AddHandler(mux::UIElement::PointerCanceledEvent(), tracker->canceledHandler, true);
  native.gestures = std::move(tracker);
}

void GestureTracker::deliver(WinGestureRecognizer& recognizer, State state, const std::shared_ptr<WinView>& view) {
  recognizer._state = state;
  try {
    recognizer.notify(view);
  } catch (...) {
    report();
  }
}

void GestureTracker::giveUp(WinGestureRecognizer& recognizer, const std::shared_ptr<WinView>& view) {
  if (recognizer.isActive()) {
    deliver(recognizer, State::CANCELLED, view);
  } else {
    recognizer.fail();
  }
}

bool GestureTracker::requiresFailure(const std::shared_ptr<WinGestureRecognizer>& recognizer, const std::shared_ptr<WinGestureRecognizer>& other) {
  return recognizer->relates(GestureRelationKind::RequireFailure, other) || other->relates(GestureRelationKind::BeRequiredToFail, recognizer);
}

bool GestureTracker::mayRecognizeTogether(const std::shared_ptr<WinGestureRecognizer>& a, const std::shared_ptr<WinGestureRecognizer>& b) {
  // As in UIKit, a view's one-tap recognizer fires on each tap of a double tap and its two-tap recognizer on the second,
  // unless one of them waits for the other to fail.
  if (std::dynamic_pointer_cast<HybridTapGestureRecognizer>(a) != nullptr && std::dynamic_pointer_cast<HybridTapGestureRecognizer>(b) != nullptr &&
      a->_view.lock() == b->_view.lock()) {
    return true;
  }
  return a->relates(GestureRelationKind::RecognizeSimultaneously, b) || b->relates(GestureRelationKind::RecognizeSimultaneously, a);
}

bool GestureTracker::prevents(const std::shared_ptr<WinGestureRecognizer>& winner, const std::shared_ptr<WinGestureRecognizer>& other) {
  if (requiresFailure(other, winner)) {
    return true;
  }
  // As in UIKit, a tap leaves a recognizer that needs more taps waiting for them: a double tap on a view around it.
  const auto tap = std::dynamic_pointer_cast<HybridTapGestureRecognizer>(winner);
  const auto otherTap = std::dynamic_pointer_cast<HybridTapGestureRecognizer>(other);
  if (tap != nullptr && otherTap != nullptr && otherTap->_tapsRequired > tap->_tapsRequired) {
    return false;
  }
  return !mayRecognizeTogether(winner, other);
}

bool GestureTracker::mayBegin(WinGestureRecognizer& recognizer, const std::shared_ptr<WinView>& view) {
  try {
    return recognizer.allowsBegin(view);
  } catch (...) {
    report();
    return false;
  }
}

wf::Point GestureTracker::centroid() const {
  if (contacts.empty()) {
    return current;
  }
  double x = 0;
  double y = 0;
  for (const auto& [id, point] : contacts) {
    x += point.X;
    y += point.Y;
  }
  const auto count = static_cast<double>(contacts.size());
  return {static_cast<float>(x / count), static_cast<float>(y / count)};
}

/**
 Whether the pointer event comes from `view`'s own text box (a text input's): its recognizers see the presses the text box
 takes, as a UITextField's do on iOS.
 */
bool GestureTracker::fromOwnTextBox(WinView& view, const input::PointerRoutedEventArgs& args) {
  const auto textBox = view._native->textBox;
  if (textBox == nullptr) {
    return false;
  }
  namespace controls = mux::Controls;
  for (auto node = args.OriginalSource().try_as<mux::DependencyObject>(); node != nullptr && node != view._native->element;
       node = mux::Media::VisualTreeHelper::GetParent(node)) {
    if (node == textBox) {
      return true;
    }
    // The text box's clear button and its scroll bar are controls of their own, not the text.
    if (node.try_as<controls::Primitives::ButtonBase>() != nullptr || node.try_as<controls::Primitives::ScrollBar>() != nullptr ||
        node.try_as<controls::Primitives::Thumb>() != nullptr) {
      return false;
    }
  }
  return false;
}

bool GestureTracker::fromSessionTextBox(uint32_t pointerId, const input::PointerRoutedEventArgs& args) {
  const auto session = sessions().find(pointerId);
  if (session == sessions().end()) {
    return false;
  }
  for (const auto& weak : session->second.views) {
    if (auto other = weak.lock(); other != nullptr && other->_native != nullptr && fromOwnTextBox(*other, args)) {
      return true;
    }
  }
  return false;
}

void GestureTracker::windowReleased(const winrt::Windows::Foundation::IInspectable&, const input::PointerRoutedEventArgs& args) {
  // The release (or cancel) bubbled to the window's root after the views on its way saw it, and they ended their part of
  // the press. Views of the press still holding it never will: the pointer lifted off them, which none of them captured
  // (a text box took the press), or they were not on the way. Their sequences end now.
  try {
    if (const uint32_t id = args.Pointer().PointerId(); sessions().contains(id)) {
      endSession(id);
    }
  } catch (...) {
    report();
  }
}

void GestureTracker::watchWindow(const mux::UIElement& root) {
  const auto handler = winrt::box_value(input::PointerEventHandler(&GestureTracker::windowReleased));
  root.AddHandler(mux::UIElement::PointerReleasedEvent(), handler, true);
  root.AddHandler(mux::UIElement::PointerCanceledEvent(), handler, true);
}

void GestureTracker::forgetPresses() {
  // The sessions hold XAML pointers: released here, on the UI thread, not with the statics at exit.
  sessions().clear();
  pendingTaps().clear();
}

void GestureTracker::pressed(WinView& view, const input::PointerRoutedEventArgs& args) {
  const auto point = args.GetCurrentPoint(nullptr);
  // Only the primary button, a touch contact or the pen tip: a right click or the pen's barrel button starts nothing.
  if (point.Properties().PointerUpdateKind() != PointerUpdateKind::LeftButtonPressed) {
    return;
  }
  const uint32_t id = args.Pointer().PointerId();
  const uint32_t frame = point.FrameId();
  // A new press of this pointer: the views still tracking its previous press never saw that one end (removed from the
  // tree mid-press, or released where no view of this window saw it). Their sequences end here.
  if (const auto previous = sessions().find(id); previous != sessions().end() && previous->second.frame != frame) {
    endSession(id);
  }
  auto& tracker = *view._native->gestures;
  if (!view._userInteractionEnabled || !view.hasGestures()) {
    return;
  }
  // A XAML control inside the view took the press (a text box selecting text, a scroll bar's thumb): it is not a
  // gesture's. A press a descendant's gesture took is handled too, but that view is already in the pointer's session; and
  // a text input's own text box is the view itself.
  if (const auto session = sessions().find(id);
      args.Handled() && !fromOwnTextBox(view, args) && (session == sessions().end() || session->second.views.empty())) {
    return;
  }
  if (tracker.contacts.contains(id)) {
    return;
  }
  if (tracker.contacts.empty()) {
    tracker.startSequence(view, point, args.Pointer().PointerDeviceType() == PointerDeviceType::Mouse);
  }
  const auto before = tracker.centroid();
  tracker.contacts[id] = point.Position();
  tracker.mostContacts = std::max(tracker.mostContacts, tracker.contacts.size());
  if (tracker.contacts.size() > 1) {
    // Another finger: the centroid jumps, the translation must not.
    const auto after = tracker.centroid();
    tracker.start.X += after.X - before.X;
    tracker.start.Y += after.Y - before.Y;
    tracker.shiftSamples(after.X - before.X, after.Y - before.Y);
    tracker.current = after;
  }
  auto& session = sessions()[id];
  session.frame = frame;
  // A new press of this pointer: entries left by views that never saw it end (removed mid-press) are stale.
  std::erase_if(session.views, [id](const std::weak_ptr<WinView>& weak) {
    auto other = weak.lock();
    return other == nullptr || other->_native == nullptr || other->_native->gestures == nullptr ||
           !other->_native->gestures->contacts.contains(id);
  });
  if (session.views.empty()) {
    session.claims.clear();
    session.capturer.reset();
  }
  session.views.push_back(view.sharedView());
  // The innermost view with recognizers captures the pointer; ancestors follow the events that bubble from it.
  if (!args.Handled()) {
    view._native->element.CapturePointer(args.Pointer());
    session.capturer = view.sharedView();
    session.pointer = args.Pointer();
  }
  args.Handled(true);
  if (tracker.yielded) {
    return;
  }
  auto self = view.sharedView();
  for (const auto& recognizer : view.recognizers()) {
    if (recognizer->_state != State::FAILED && tracker.blocked(*recognizer)) {
      giveUp(*recognizer, self);
    }
  }
  // A Cancelled callback may have ended the sequence.
  if (!tracker.contacts.contains(id)) {
    return;
  }
  tracker.updateTouches(view);
  tracker.updatePans(view);
  tracker.armLongPresses(view);
}

void GestureTracker::moved(WinView& view, const input::PointerRoutedEventArgs& args) {
  auto& tracker = *view._native->gestures;
  const auto contact = tracker.contacts.find(args.Pointer().PointerId());
  // WinUI replays cached points to refresh hover, even from another window while we
  // have capture. Counting one as movement can cancel a tap or begin a pan.
  if (contact == tracker.contacts.end() || args.IsGenerated()) {
    return;
  }
  const auto point = args.GetCurrentPoint(nullptr);
  const auto previous = tracker.centroid();
  contact->second = point.Position();
  const auto next = tracker.centroid();
  const uint64_t time = point.Timestamp();
  // Touch and pen report updates while they rest too: only real movement counts.
  const bool movedNow = next.X != previous.X || next.Y != previous.Y;
  if (movedNow) {
    tracker.sample(point.FrameId(), time, next);
    tracker.lastMove = time;
  }
  tracker.current = next;
  tracker.farthest = std::max(tracker.farthest, distance(next, tracker.start));
  if (tracker.yielded || !movedNow) {
    return;
  }
  auto self = view.sharedView();
  const double moved = distance(tracker.current, tracker.start);

  tracker.updatePans(view);
  for (const auto& tap : view._taps) {
    if (tap->_state == State::POSSIBLE && tracker.farthest > kTapMovement) {
      tap->fail();
    }
  }
  // A long press fails when the contacts stray before its delay ends; once begun, movement is Changed.
  const auto longPresses = view._longPresses;
  for (const auto& longPress : longPresses) {
    if (longPress->isActive()) {
      deliver(*longPress, State::CHANGED, self);
    } else if (longPress->_state == State::POSSIBLE && moved > longPress->_movement) {
      longPress->fail();
    }
  }
  if (std::any_of(longPresses.begin(), longPresses.end(), [](const auto& longPress) { return longPress->_waiting; })) {
    tracker.beginLongPresses(view);
  }

  const auto pans = view._pans;
  for (const auto& pan : pans) {
    if (tracker.yielded) {
      break;
    }
    if (pan->isActive()) {
      deliver(*pan, State::CHANGED, self);
      continue;
    }
    const auto count = static_cast<double>(tracker.contacts.size());
    if (pan->_state != State::POSSIBLE || !pan->_enabled || moved < kPanBeginDistance || count < pan->_minTouches ||
        count > pan->_maxTouches) {
      continue;
    }
    // Events reach the innermost view first: if one of its gestures already took the pointer, this one sits out.
    if (tracker.blocked(*pan)) {
      pan->fail();
      continue;
    }
    if (tracker.mustWait(*pan)) {
      continue;
    }
    // translation() and velocity() are already valid inside gestureRecognizerShouldBegin.
    if (!mayBegin(*pan, self)) {
      pan->_state = State::FAILED;
      continue;
    }
    tracker.claim(view, pan);
    deliver(*pan, State::BEGAN, self);
  }
}

void GestureTracker::released(WinView& view, const input::PointerRoutedEventArgs& args) {
  auto& tracker = *view._native->gestures;
  const uint32_t id = args.Pointer().PointerId();
  const auto contact = tracker.contacts.find(id);
  if (contact == tracker.contacts.end()) {
    return;
  }
  const auto point = args.GetCurrentPoint(nullptr);
  contact->second = point.Position();
  tracker.current = tracker.centroid();
  // A release away from the press (with no move event before it) counts against a tap's movement limit too.
  tracker.farthest = std::max(tracker.farthest, distance(tracker.current, tracker.start));

  if (tracker.contacts.size() > 1) {
    // One finger of several lifts: the rest carry on, without a jump in the translation.
    tracker.contacts.erase(contact);
    const auto after = tracker.centroid();
    tracker.start.X += after.X - tracker.current.X;
    tracker.start.Y += after.Y - tracker.current.Y;
    tracker.shiftSamples(after.X - tracker.current.X, after.Y - tracker.current.Y);
    tracker.current = after;
    tracker.forget(view, id);
    if (!tracker.yielded) {
      tracker.updateTouches(view);
      tracker.updatePans(view);
      for (const auto& longPress : view._longPresses) {
        if (longPress->_state == State::POSSIBLE && static_cast<double>(tracker.contacts.size()) < longPress->_touchesRequired) {
          longPress->fail();
        }
      }
    }
    return;
  }

  auto self = view.sharedView();
  // Only a release that could be a tap starts or continues a run of taps: not the end of a long press or a pan,
  // nor one that moved too far.
  bool tapRelease = false;
  if (!tracker.yielded) {
    if (point.Timestamp() > tracker.lastMove && point.Timestamp() - tracker.lastMove > kRestMicroseconds) {
      tracker.velocity = {};
    }
    tracker.updatePans(view);
    bool began = false;
    const auto pans = view._pans;
    for (const auto& pan : pans) {
      if (pan->isActive()) {
        began = true;
        deliver(*pan, State::ENDED, self);
      }
    }
    const auto longPresses = view._longPresses;
    for (const auto& longPress : longPresses) {
      if (longPress->isActive()) {
        began = true;
        deliver(*longPress, State::ENDED, self);
      }
    }
    tapRelease = !began && tracker.farthest <= kTapMovement;
    if (tracker.farthest <= kTapMovement && view._userInteractionEnabled) {
      // A tap: released inside the view, not far from where it pressed, with the right number of contacts and of quick
      // taps in a row.
      const auto local = args.GetCurrentPoint(view._native->element).Position();
      const auto size = view._native->element.ActualSize();
      if (local.X >= 0 && local.Y >= 0 && local.X <= size.x && local.Y <= size.y) {
        const auto taps = view._taps;
        for (const auto& tap : taps) {
          if (!tap->_enabled || tap->_state == State::FAILED || static_cast<double>(tracker.mostContacts) != tap->_touchesRequired ||
              std::fmod(static_cast<double>(tracker.tapCount), tap->_tapsRequired) != 0 || tracker.blocked(*tap)) {
            continue;
          }
          std::vector<std::shared_ptr<WinGestureRecognizer>> waitsFor;
          for (const auto& rival : tracker.rivals()) {
            // The release ends the press for every other kind of gesture: only a tap may still recognize after it.
            const auto other = std::dynamic_pointer_cast<HybridTapGestureRecognizer>(rival);
            if (other != nullptr && other != tap && other->_enabled && other->_state == State::POSSIBLE && requiresFailure(tap, other)) {
              waitsFor.push_back(other);
            }
          }
          if (!waitsFor.empty()) {
            addPendingTap(tap, self, std::move(waitsFor));
            continue;
          }
          bool fired = false;
          try {
            fired = tap->fire(self);
          } catch (...) {
            report();
          }
          if (fired && view._native->gestures != nullptr) {
            // Another tap on the same release, in this view or an ancestor, does not fire too.
            tracker.claim(view, tap);
            // The claim made this tap's rivals give up, not the tap: a press has one release.
          }
        }
      }
    }
  }
  tracker.lastReleaseMs = tapRelease ? nowMs() : -1e12;
  tracker.lastReleasePoint = point.Position();
  tracker.contacts.erase(id);
  tracker.forget(view, id);
  tracker.endSequence(view);
  if (!pendingTaps().empty()) {
    // After the release reached the ancestors: the gesture a tap waits for may be theirs.
    nitro::windows::enqueueOnUIThread([] { resolvePendingTaps(); });
  }
}

void GestureTracker::lost(WinView& view, const input::PointerRoutedEventArgs& args) {
  const uint32_t id = args.Pointer().PointerId();
  // A text input's text box captures the mouse (or pen) while it selects, and lets it go as the button comes up, before
  // the release reaches the views of the press (the text input, and views around it that follow the press): that ends
  // none of their gestures. If no release follows (the capture was taken away: the window lost the focus, a flyout
  // opened), the press ends after the events now being dispatched. A touch the text box's scroller takes over still ends
  // them.
  if (args.Pointer().PointerDeviceType() != PointerDeviceType::Touch && fromSessionTextBox(id, args)) {
    const uint32_t frame = sessions().find(id)->second.frame;
    nitro::windows::enqueueOnUIThread([id, frame] {
      if (const auto session = sessions().find(id); session != sessions().end() && session->second.frame == frame) {
        try {
          endSession(id);
        } catch (...) {
          report();
        }
      }
    });
    return;
  }
  // A view of the press is leaving the tree (removed, or moved: React reorders keyed children with insertBefore, which
  // detaches first). Not the press's end: detached() ends it, or captures again, once the removal is over.
  if (removals > 0) {
    return;
  }
  // A scroll view took the touch over: no gesture comes of this sequence.
  drop(view, id);
}

void GestureTracker::canceled(WinView& view, const input::PointerRoutedEventArgs& args) {
  // The system cancelled the pointer: no gesture comes of this sequence.
  drop(view, args.Pointer().PointerId());
}

GestureTracker::Removal::Removal() {
  ++removals;
}

GestureTracker::Removal::~Removal() {
  --removals;
}

void GestureTracker::drop(WinView& view, uint32_t pointerId) {
  auto& tracker = *view._native->gestures;
  if (!tracker.contacts.contains(pointerId)) {
    // Capture ends after every release too, once the sequence is over.
    return;
  }
  tracker.yield(view);
  // The Cancelled callbacks may have ended the sequence already.
  if (!tracker.contacts.contains(pointerId)) {
    return;
  }
  tracker.contacts.erase(pointerId);
  tracker.forget(view, pointerId);
  if (tracker.contacts.empty()) {
    tracker.endSequence(view);
  }
}

void GestureTracker::endSession(uint32_t pointerId) {
  const auto session = sessions().find(pointerId);
  if (session == sessions().end()) {
    return;
  }
  const auto views = std::move(session->second.views);
  sessions().erase(session);
  for (const auto& weak : views) {
    if (auto other = weak.lock(); other != nullptr && other->_native != nullptr && other->_native->gestures != nullptr) {
      drop(*other, pointerId);
    }
  }
}

void GestureTracker::detached(WinView& view) {
  // The pointers views of the subtree track, with the press each belongs to.
  std::vector<std::pair<uint32_t, uint32_t>> pressed;
  const std::function<void(WinView&)> visit = [&](WinView& node) {
    if (node._native != nullptr && node._native->gestures != nullptr) {
      for (const auto& [id, point] : node._native->gestures->contacts) {
        if (const auto session = sessions().find(id); session != sessions().end()) {
          pressed.emplace_back(id, session->second.frame);
        }
      }
    }
    for (const auto& child : node.children()) {
      visit(*child);
    }
  };
  visit(view);
  if (pressed.empty()) {
    return;
  }
  // After the call that removed the view (no JS callback runs inside it), and only if that press has not ended by then:
  // the views that stay may still see its release. A view put back in the tree by then was moved, not removed (React
  // reorders keyed children with insertBefore, which detaches first): as on iOS, its presses carry on.
  std::weak_ptr<WinView> root = view.sharedView();
  nitro::windows::enqueueOnUIThread([pressed, root] {
    if (auto moved = root.lock(); moved != nullptr && !moved->_parent.expired()) {
      // The press goes on, as on iOS, once the view that had the pointer captured takes it back: the release must reach
      // the press's views wherever it happens. If it cannot (no view captured the press, or the pointer is up already),
      // the press ends here, as for a removal.
      for (const auto& [id, frame] : pressed) {
        const auto session = sessions().find(id);
        if (session == sessions().end() || session->second.frame != frame) {
          continue;
        }
        bool captured = false;
        try {
          auto capturer = session->second.capturer.lock();
          captured = capturer != nullptr && capturer->_native != nullptr && capturer->_native->element.XamlRoot() != nullptr &&
                     session->second.pointer != nullptr && capturer->_native->element.CapturePointer(session->second.pointer);
          if (!captured) {
            endSession(id);
          }
        } catch (...) {
          report();
        }
      }
      return;
    }
    for (const auto& [id, frame] : pressed) {
      if (const auto session = sessions().find(id); session != sessions().end() && session->second.frame == frame) {
        try {
          endSession(id);
        } catch (...) {
          report();
        }
      }
    }
  });
}

void GestureTracker::recognizersReplaced(WinView& view, const std::vector<std::shared_ptr<WinGestureRecognizer>>& previous) {
  if (view._native->gestures == nullptr || view._native->gestures->contacts.empty()) {
    return;
  }
  const auto current = view.recognizers();
  const auto contains = [](const auto& list, const std::shared_ptr<WinGestureRecognizer>& recognizer) {
    return std::find(list.begin(), list.end(), recognizer) != list.end();
  };
  // Recognizers that were active and are set again in the same turn (removed, then added back): JS saw them begin, so
  // they end with Cancelled before sitting out the rest of the sequence.
  std::vector<std::shared_ptr<WinGestureRecognizer>> rejoined;
  for (const auto& recognizer : current) {
    if (!contains(previous, recognizer)) {
      if (recognizer->isActive()) {
        rejoined.push_back(recognizer);
      }
      // Joined mid-sequence: it sees the next one (endSequence makes it Possible again).
      recognizer->_state = State::FAILED;
    }
  }
  std::vector<std::shared_ptr<WinGestureRecognizer>> removed;
  for (const auto& recognizer : previous) {
    if (recognizer->isActive() && !contains(current, recognizer)) {
      removed.push_back(recognizer);
    }
  }
  if (removed.empty() && rejoined.empty()) {
    return;
  }
  // Not inside setGestureRecognizers, which JS is calling.
  std::weak_ptr<WinView> weak = view.sharedView();
  nitro::windows::enqueueOnUIThread([weak, removed, rejoined] {
    auto self = weak.lock();
    for (const auto& recognizer : removed) {
      if (!recognizer->isActive()) {
        continue;
      }
      if (self != nullptr) {
        deliver(*recognizer, State::CANCELLED, self);
      } else {
        recognizer->_state = State::CANCELLED;
      }
    }
    for (const auto& recognizer : rejoined) {
      if (recognizer->_state != State::FAILED) {
        continue;  // the sequence ended already, and the recognizer is Possible again
      }
      if (self != nullptr) {
        deliver(*recognizer, State::CANCELLED, self);
      }
      recognizer->_state = State::FAILED;
    }
  });
}

void GestureTracker::timerFired(WinView& view) {
  auto& tracker = *view._native->gestures;
  if (!tracker.contacts.empty()) {
    tracker.beginLongPresses(view);
  }
}

void GestureTracker::startSequence(WinView& view, const PointerPoint& point, bool isMouse) {
  mouse = isMouse;
  yielded = false;
  mostContacts = 0;
  const auto position = point.Position();
  const double now = nowMs();
  // Quick presses in a row count as a double (triple, ...) tap: the system double-click time, and its distance for a
  // mouse (a slightly larger one for fingers and pens).
  const double scale = std::max(view.displayScale(), 1.0);
  const double tolerance = mouse ? GetSystemMetrics(SM_CXDOUBLECLK) / 2.0 / scale : kTouchTapDistance;
  const bool continues = now - lastReleaseMs <= GetDoubleClickTime() && distance(position, lastReleasePoint) <= tolerance;
  tapCount = continues ? tapCount + 1 : 1;
  if (!continues) {
    ++run;
  }
  start = position;
  current = position;
  farthest = 0;
  velocity = {};
  samples = {{point.FrameId(), point.Timestamp(), position}};
  lastMove = point.Timestamp();
  for (const auto& tap : view._taps) {
    tap->_state = State::POSSIBLE;
  }
  for (const auto& longPress : view._longPresses) {
    longPress->_state = State::POSSIBLE;
    longPress->_heldSince = -1;
    longPress->_waiting = false;
  }
  for (const auto& pan : view._pans) {
    pan->_state = State::POSSIBLE;
  }
}

void GestureTracker::endSequence(WinView& view) {
  if (timer != nullptr) {
    timer.Stop();
  }
  contacts.clear();
  mostContacts = 0;
  yielded = false;
  updateTouches(view);
  for (const auto& tap : view._taps) {
    tap->_state = State::POSSIBLE;
  }
  for (const auto& longPress : view._longPresses) {
    longPress->_state = State::POSSIBLE;
    longPress->_heldSince = -1;
    longPress->_waiting = false;
  }
  for (const auto& pan : view._pans) {
    pan->_state = State::POSSIBLE;
  }
}

void GestureTracker::cancel(WinView& view) {
  if (timer != nullptr) {
    timer.Stop();
  }
  auto self = view.sharedView();
  for (const auto& recognizer : view.recognizers()) {
    giveUp(*recognizer, self);
  }
}

void GestureTracker::yield(WinView& view) {
  if (yielded) {
    return;
  }
  yielded = true;
  cancel(view);
}

std::vector<std::shared_ptr<WinGestureRecognizer>> GestureTracker::rivals() const {
  std::vector<std::shared_ptr<WinGestureRecognizer>> result;
  std::vector<std::shared_ptr<WinView>> visited;
  for (const auto& [id, point] : contacts) {
    const auto session = sessions().find(id);
    if (session == sessions().end()) {
      continue;
    }
    for (const auto& weak : session->second.views) {
      auto view = weak.lock();
      if (view == nullptr || view->_native == nullptr || view->_native->gestures == nullptr ||
          std::find(visited.begin(), visited.end(), view) != visited.end()) {
        continue;
      }
      visited.push_back(view);
      const auto recognizers = view->recognizers();
      result.insert(result.end(), recognizers.begin(), recognizers.end());
    }
  }
  return result;
}

void GestureTracker::claim(WinView& view, const std::shared_ptr<WinGestureRecognizer>& winner) {
  for (const auto& [id, point] : contacts) {
    sessions()[id].claims.push_back(winner);
  }
  // A tap waiting for this gesture's failure does not fire.
  std::erase_if(pendingTaps(), [&winner](const PendingTap& pending) {
    return std::any_of(pending.waitsFor.begin(), pending.waitsFor.end(), [&winner](const auto& entry) { return entry.first.lock() == winner; });
  });
  // All of them before any callback: a Cancelled callback may change anything.
  std::vector<std::shared_ptr<WinGestureRecognizer>> losers;
  for (const auto& rival : rivals()) {
    if (rival != winner && rival->_state != State::FAILED && prevents(winner, rival)) {
      losers.push_back(rival);
    }
  }
  for (const auto& loser : losers) {
    if (auto owner = loser->_view.lock()) {
      giveUp(*loser, owner);
    }
  }
}

bool GestureTracker::blocked(WinGestureRecognizer& recognizer) const {
  const auto self = recognizer.sharedRecognizer();
  for (const auto& [id, point] : contacts) {
    const auto session = sessions().find(id);
    if (session == sessions().end()) {
      continue;
    }
    // A copy: the relation callbacks run JavaScript.
    const auto claims = session->second.claims;
    for (const auto& weak : claims) {
      if (auto claimer = weak.lock(); claimer != nullptr && claimer != self && prevents(claimer, self)) {
        return true;
      }
    }
  }
  return false;
}

bool GestureTracker::mustWait(WinGestureRecognizer& recognizer) const {
  const auto self = recognizer.sharedRecognizer();
  for (const auto& rival : rivals()) {
    if (rival != self && rival->_enabled && rival->_state == State::POSSIBLE && requiresFailure(self, rival)) {
      return true;
    }
  }
  return false;
}

bool GestureTracker::mayStillTap(HybridTapGestureRecognizer& tap, uint64_t run) {
  const auto view = tap._view.lock();
  if (view == nullptr || !tap._enabled || view->_native == nullptr || view->_native->gestures == nullptr) {
    return false;
  }
  const auto& tracker = *view->_native->gestures;
  if (tracker.run != run) {
    return false;
  }
  if (!tracker.contacts.empty()) {
    return tap._state == State::POSSIBLE;
  }
  // Between two presses of the run: the next one has the system's double-click time to come.
  return nowMs() - tracker.lastReleaseMs <= GetDoubleClickTime() && std::fmod(static_cast<double>(tracker.tapCount), tap._tapsRequired) != 0;
}

void GestureTracker::addPendingTap(const std::shared_ptr<HybridTapGestureRecognizer>& tap, const std::shared_ptr<WinView>& view,
                                   std::vector<std::shared_ptr<WinGestureRecognizer>> waitsFor) {
  PendingTap pending{tap, view, {}};
  for (const auto& other : waitsFor) {
    const auto owner = other->_view.lock();
    if (owner != nullptr && owner->_native->gestures != nullptr) {
      pending.waitsFor.emplace_back(other, owner->_native->gestures->run);
    }
  }
  pendingTaps().push_back(std::move(pending));
}

void GestureTracker::resolvePendingTaps() {
  // Never released: a timer released at exit, after the UI thread's queue shut down, would call into it.
  static auto& retry = *new std::optional<winrt::Microsoft::UI::Dispatching::DispatcherQueueTimer>();
  std::vector<PendingTap> ready;
  bool betweenPresses = false;
  std::erase_if(pendingTaps(), [&](const PendingTap& pending) {
    bool waits = false;
    for (const auto& [weak, run] : pending.waitsFor) {
      auto other = std::dynamic_pointer_cast<HybridTapGestureRecognizer>(weak.lock());
      if (other != nullptr && mayStillTap(*other, run)) {
        waits = true;
      }
    }
    if (waits) {
      betweenPresses = true;
      return false;
    }
    ready.push_back(pending);
    return true;
  });
  if (betweenPresses) {
    // The double-click time runs out without an event. While a press of the run is down, its release looks again.
    if (!retry.has_value()) {
      retry = winrt::Microsoft::UI::Dispatching::DispatcherQueue::GetForCurrentThread().CreateTimer();
      retry->IsRepeating(false);
      retry->Tick([](auto&&, auto&&) { resolvePendingTaps(); });
    }
    retry->Stop();
    retry->Interval(std::chrono::milliseconds(GetDoubleClickTime() + 10));
    retry->Start();
  }
  for (const auto& pending : ready) {
    auto view = pending.view.lock();
    if (view == nullptr || !pending.tap->_enabled || !view->_userInteractionEnabled || pending.tap->_view.lock() != view) {
      continue;
    }
    try {
      pending.tap->fire(view);
    } catch (...) {
      report();
    }
  }
}

void GestureTracker::forget(WinView& view, uint32_t pointerId) {
  const auto session = sessions().find(pointerId);
  if (session == sessions().end()) {
    return;
  }
  auto& views = session->second.views;
  std::erase_if(views, [&view](const std::weak_ptr<WinView>& weak) {
    auto other = weak.lock();
    return other == nullptr || other.get() == &view;
  });
  if (views.empty()) {
    sessions().erase(session);
  }
}

void GestureTracker::updateTouches(WinView& view) {
  const auto touches = contacts.size();
  for (const auto& tap : view._taps) {
    tap->_touches = touches;
  }
  for (const auto& longPress : view._longPresses) {
    longPress->_touches = touches;
  }
  for (const auto& pan : view._pans) {
    pan->_touches = touches;
  }
}

void GestureTracker::updatePans(WinView& view) {
  for (const auto& recognizer : view.recognizers()) {
    recognizer->_pointer = {current.X, current.Y};
  }
  for (const auto& pan : view._pans) {
    pan->_startX = start.X;
    pan->_startY = start.Y;
    pan->_currentX = current.X;
    pan->_currentY = current.Y;
    pan->_velocityX = velocity.X;
    pan->_velocityY = velocity.Y;
  }
}

void GestureTracker::armLongPresses(WinView& view) {
  const double now = nowMs();
  double next = std::numeric_limits<double>::infinity();
  const auto count = static_cast<double>(contacts.size());
  for (const auto& longPress : view._longPresses) {
    if (!longPress->_enabled || longPress->_state != State::POSSIBLE || longPress->_waiting) {
      continue;
    }
    if (count > longPress->_touchesRequired) {
      longPress->fail();
      continue;
    }
    if (count < longPress->_touchesRequired) {
      continue;
    }
    // The final press of a run: numberOfTapsRequired full taps came just before it. A longer run counts in groups, as
    // UIKit's recognizer starts over after a press that was not held: with 0 (the default) every press can be a long
    // press, one right after a tap too.
    if (std::fmod(static_cast<double>(tapCount - 1), longPress->_tapsRequired + 1) != longPress->_tapsRequired) {
      longPress->_state = State::FAILED;
      continue;
    }
    if (longPress->_heldSince < 0) {
      longPress->_heldSince = now;
    }
    next = std::min(next, longPress->_heldSince + longPress->_duration * 1000);
  }
  if (!std::isfinite(next)) {
    if (timer != nullptr) {
      timer.Stop();
    }
    return;
  }
  if (next <= now) {
    beginLongPresses(view);
    return;
  }
  if (timer == nullptr) {
    timer = winrt::Microsoft::UI::Dispatching::DispatcherQueue::GetForCurrentThread().CreateTimer();
    timer.IsRepeating(false);
    std::weak_ptr<WinView> weak = view.sharedView();
    tick = timer.Tick(winrt::auto_revoke, [weak](auto&&, auto&&) {
      if (auto self = weak.lock(); self != nullptr && self->_native->gestures != nullptr) {
        try {
          GestureTracker::timerFired(*self);
        } catch (...) {
          report();
        }
      }
    });
  }
  timer.Stop();
  timer.Interval(wf::TimeSpan(static_cast<int64_t>(std::min(next - now, kLongestTimerMs) * 10'000)));
  timer.Start();
}

void GestureTracker::beginLongPresses(WinView& view) {
  if (yielded) {
    return;
  }
  const double now = nowMs();
  auto self = view.sharedView();
  const auto longPresses = view._longPresses;
  for (const auto& longPress : longPresses) {
    if (longPress->_state != State::POSSIBLE || longPress->_heldSince < 0 || now + 1 < longPress->_heldSince + longPress->_duration * 1000) {
      continue;
    }
    longPress->_waiting = false;
    if (blocked(*longPress)) {
      longPress->fail();
      continue;
    }
    if (mustWait(*longPress)) {
      longPress->_waiting = true;
      continue;
    }
    if (!mayBegin(*longPress, self)) {
      longPress->fail();
      continue;
    }
    claim(view, longPress);
    deliver(*longPress, State::BEGAN, self);
  }
  // Others are still waiting for longer delays.
  armLongPresses(view);
}

void GestureTracker::sample(uint32_t frame, uint64_t time, wf::Point position) {
  if (!samples.empty() && samples.back().frame == frame) {
    // Another contact of the same input frame: the frame's centroid is the one after all of them moved.
    samples.back().position = position;
    samples.back().time = std::max(samples.back().time, time);
  } else {
    samples.push_back({frame, time, position});
  }
  const uint64_t newest = samples.back().time;
  while (samples.size() > 2 && newest - samples.front().time > kVelocityWindow) {
    samples.erase(samples.begin());
  }
  const auto& first = samples.front();
  const auto& last = samples.back();
  if (last.time > first.time) {
    const double seconds = static_cast<double>(last.time - first.time) / 1e6;
    velocity = {static_cast<float>((last.position.X - first.position.X) / seconds), static_cast<float>((last.position.Y - first.position.Y) / seconds)};
  }
}

void GestureTracker::shiftSamples(float dx, float dy) {
  for (auto& entry : samples) {
    entry.position.X += dx;
    entry.position.Y += dy;
  }
}

} // namespace margelo::nitro::renderer
