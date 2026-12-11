#include "Gestures.hpp"
#include <NitroModules/GlobalErrorHandler.hpp>
#include <NitroUIRenderer/HybridLongPressGestureRecognizer.hpp>
#include <NitroUIRenderer/HybridPanGestureRecognizer.hpp>
#include <NitroUIRenderer/HybridTapGestureRecognizer.hpp>
#include <NitroUIRenderer/WinView.hpp>
#include <algorithm>
#include <chrono>
#include <cmath>
#include <limits>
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

double nowMs() {
  return std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now().time_since_epoch()).count();
}

double distance(wf::Point a, wf::Point b) {
  return std::hypot(static_cast<double>(a.X) - b.X, static_cast<double>(a.Y) - b.Y);
}

void report() {
  GlobalErrorHandler::reportError(ErrorSource::UICallback, std::current_exception());
}

/** The views tracking a pointer, innermost first, and the one whose gesture claimed it. UI thread only. */
struct PointerSession {
  std::weak_ptr<WinView> owner;
  std::vector<std::weak_ptr<WinView>> views;
};

std::unordered_map<uint32_t, PointerSession>& sessions() {
  static std::unordered_map<uint32_t, PointerSession> map;
  return map;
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

bool HybridTapGestureRecognizer::allowsBegin(const std::shared_ptr<WinView>& view) {
  if (!_shouldBegin.has_value()) {
    return true;
  }
  return _shouldBegin->callSync(std::dynamic_pointer_cast<HybridTapGestureRecognizerSpec>(shared_from_this()), view);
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
  tracker->canceledHandler = handler(&GestureTracker::lost);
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

void GestureTracker::pressed(WinView& view, const input::PointerRoutedEventArgs& args) {
  auto& tracker = *view._native->gestures;
  if (!view._userInteractionEnabled || !view.hasGestures()) {
    return;
  }
  const auto point = args.GetCurrentPoint(nullptr);
  // Only the primary button, a touch contact or the pen tip: a right click or the pen's barrel button starts nothing.
  if (point.Properties().PointerUpdateKind() != PointerUpdateKind::LeftButtonPressed) {
    return;
  }
  const uint32_t id = args.Pointer().PointerId();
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
    tracker.current = after;
  }
  auto& session = sessions()[id];
  // A new press of this pointer: entries left by views that never saw it end (removed mid-press) are stale.
  std::erase_if(session.views, [id](const std::weak_ptr<WinView>& weak) {
    auto other = weak.lock();
    return other == nullptr || other->_native == nullptr || other->_native->gestures == nullptr ||
           !other->_native->gestures->contacts.contains(id);
  });
  if (session.views.empty()) {
    session.owner.reset();
  }
  session.views.push_back(view.sharedView());
  // The innermost view with recognizers captures the pointer; ancestors follow the events that bubble from it.
  if (!args.Handled()) {
    view._native->element.CapturePointer(args.Pointer());
  }
  args.Handled(true);
  if (tracker.yielded) {
    return;
  }
  if (tracker.claimedElsewhere(view)) {
    tracker.yield(view);
    return;
  }
  tracker.updateTouches(view);
  tracker.updatePans(view);
  tracker.armLongPresses(view);
}

void GestureTracker::moved(WinView& view, const input::PointerRoutedEventArgs& args) {
  auto& tracker = *view._native->gestures;
  const auto contact = tracker.contacts.find(args.Pointer().PointerId());
  if (contact == tracker.contacts.end()) {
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
    const double seconds = static_cast<double>(time - tracker.lastSample) / 1e6;
    if (time > tracker.lastSample && seconds > 0.0001) {
      tracker.velocity = {static_cast<float>((next.X - previous.X) / seconds), static_cast<float>((next.Y - previous.Y) / seconds)};
    }
    tracker.lastMove = time;
  }
  tracker.lastSample = time;
  tracker.current = next;
  if (tracker.yielded || !movedNow) {
    return;
  }
  auto self = view.sharedView();
  const double moved = distance(tracker.current, tracker.start);

  // A long press fails when the contacts stray before its delay ends; once begun, movement is Changed.
  const auto longPresses = view._longPresses;
  for (const auto& longPress : longPresses) {
    if (longPress->isActive()) {
      deliver(*longPress, State::CHANGED, self);
    } else if (longPress->_state == State::POSSIBLE && moved > longPress->_movement) {
      longPress->_state = State::FAILED;
      longPress->_heldSince = -1;
    }
  }

  tracker.updatePans(view);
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
    if (tracker.claimedElsewhere(view)) {
      tracker.yield(view);
      break;
    }
    // translation() and velocity() are already valid inside gestureRecognizerShouldBegin.
    if (!mayBegin(*pan, self)) {
      pan->_state = State::FAILED;
      continue;
    }
    tracker.claim(view, pan.get());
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

  if (tracker.contacts.size() > 1) {
    // One finger of several lifts: the rest carry on, without a jump in the translation.
    tracker.contacts.erase(contact);
    const auto after = tracker.centroid();
    tracker.start.X += after.X - tracker.current.X;
    tracker.start.Y += after.Y - tracker.current.Y;
    tracker.current = after;
    tracker.forget(view, id);
    if (!tracker.yielded) {
      tracker.updateTouches(view);
      tracker.updatePans(view);
      for (const auto& longPress : view._longPresses) {
        if (longPress->_state == State::POSSIBLE && static_cast<double>(tracker.contacts.size()) < longPress->_touchesRequired) {
          longPress->_state = State::FAILED;
          longPress->_heldSince = -1;
        }
      }
    }
    return;
  }

  auto self = view.sharedView();
  // Only a release that could be a tap starts or continues a run of taps: not the end of a long press or a pan.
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
    tapRelease = !began;
    if (!began && !tracker.claimedElsewhere(view) && view._userInteractionEnabled) {
      // A tap: released inside the view, with the right number of contacts and of quick taps in a row.
      const auto local = args.GetCurrentPoint(view._native->element).Position();
      const auto size = view._native->element.ActualSize();
      if (local.X >= 0 && local.Y >= 0 && local.X <= size.x && local.Y <= size.y) {
        bool fired = false;
        const auto taps = view._taps;
        for (const auto& tap : taps) {
          if (!tap->_enabled || static_cast<double>(tracker.mostContacts) != tap->_touchesRequired ||
              std::fmod(static_cast<double>(tracker.tapCount), tap->_tapsRequired) != 0) {
            continue;
          }
          try {
            fired = tap->fire(self) || fired;
          } catch (...) {
            report();
          }
        }
        if (fired && view._native->gestures != nullptr) {
          // An ancestor's tap on the same release does not fire too.
          tracker.claim(view, nullptr);
        }
      }
    }
  }
  tracker.lastReleaseMs = tapRelease ? nowMs() : -1e12;
  tracker.lastReleasePoint = point.Position();
  tracker.contacts.erase(id);
  tracker.forget(view, id);
  tracker.endSequence(view);
}

void GestureTracker::lost(WinView& view, const input::PointerRoutedEventArgs& args) {
  auto& tracker = *view._native->gestures;
  const uint32_t id = args.Pointer().PointerId();
  if (!tracker.contacts.contains(id)) {
    // Capture ends after every release too, once the sequence is over.
    return;
  }
  // A scroll view took the touch over, or the system cancelled the pointer: no gesture comes of this sequence.
  tracker.yield(view);
  tracker.contacts.erase(id);
  tracker.forget(view, id);
  if (tracker.contacts.empty()) {
    tracker.endSequence(view);
  }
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
  const double scale = std::max(WinContext::scale(), 1.0);
  const double tolerance = mouse ? GetSystemMetrics(SM_CXDOUBLECLK) / 2.0 / scale : kTouchTapDistance;
  const bool continues = now - lastReleaseMs <= GetDoubleClickTime() && distance(position, lastReleasePoint) <= tolerance;
  tapCount = continues ? tapCount + 1 : 1;
  start = position;
  current = position;
  velocity = {};
  lastSample = point.Timestamp();
  lastMove = lastSample;
  for (const auto& tap : view._taps) {
    tap->_state = State::POSSIBLE;
  }
  for (const auto& longPress : view._longPresses) {
    longPress->_state = State::POSSIBLE;
    longPress->_heldSince = -1;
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
  const auto longPresses = view._longPresses;
  for (const auto& longPress : longPresses) {
    longPress->_heldSince = -1;
    if (longPress->isActive()) {
      deliver(*longPress, State::CANCELLED, self);
    } else if (longPress->_state == State::POSSIBLE) {
      longPress->_state = State::FAILED;
    }
  }
  const auto pans = view._pans;
  for (const auto& pan : pans) {
    if (pan->isActive()) {
      deliver(*pan, State::CANCELLED, self);
    } else if (pan->_state == State::POSSIBLE) {
      pan->_state = State::FAILED;
    }
  }
  for (const auto& tap : view._taps) {
    tap->_state = State::FAILED;
  }
}

void GestureTracker::yield(WinView& view) {
  if (yielded) {
    return;
  }
  yielded = true;
  cancel(view);
}

void GestureTracker::claim(WinView& view, WinGestureRecognizer* winner) {
  auto self = view.sharedView();
  std::vector<std::shared_ptr<WinView>> others;
  for (const auto& [id, point] : contacts) {
    auto& session = sessions()[id];
    session.owner = self;
    for (const auto& weak : session.views) {
      if (auto other = weak.lock(); other != nullptr && other != self &&
                                    std::find(others.begin(), others.end(), other) == others.end()) {
        others.push_back(other);
      }
    }
  }
  // One gesture per sequence: this view's other recognizers that have not begun fail.
  if (timer != nullptr) {
    timer.Stop();
  }
  for (const auto& longPress : view._longPresses) {
    if (static_cast<WinGestureRecognizer*>(longPress.get()) != winner && longPress->_state == State::POSSIBLE) {
      longPress->_state = State::FAILED;
      longPress->_heldSince = -1;
    }
  }
  for (const auto& pan : view._pans) {
    if (static_cast<WinGestureRecognizer*>(pan.get()) != winner && pan->_state == State::POSSIBLE) {
      pan->_state = State::FAILED;
    }
  }
  // Last: yielding runs the other views' Cancelled callbacks, which may change anything.
  for (const auto& other : others) {
    if (other->_native->gestures != nullptr) {
      other->_native->gestures->yield(*other);
    }
  }
}

bool GestureTracker::claimedElsewhere(const WinView& view) const {
  for (const auto& [id, point] : contacts) {
    const auto session = sessions().find(id);
    if (session == sessions().end()) {
      continue;
    }
    if (auto owner = session->second.owner.lock(); owner != nullptr && owner.get() != &view) {
      return true;
    }
  }
  return false;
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
    if (!longPress->_enabled || longPress->_state != State::POSSIBLE) {
      continue;
    }
    if (count > longPress->_touchesRequired) {
      longPress->_state = State::FAILED;
      longPress->_heldSince = -1;
      continue;
    }
    if (count < longPress->_touchesRequired) {
      continue;
    }
    // The final press of a run: numberOfTapsRequired full taps came just before it.
    if (static_cast<double>(tapCount) != longPress->_tapsRequired + 1) {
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
  timer.Interval(wf::TimeSpan(static_cast<int64_t>((next - now) * 10'000)));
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
    if (claimedElsewhere(view)) {
      yield(view);
      return;
    }
    if (!mayBegin(*longPress, self)) {
      longPress->_state = State::FAILED;
      longPress->_heldSince = -1;
      continue;
    }
    claim(view, longPress.get());
    deliver(*longPress, State::BEGAN, self);
    return;
  }
  // Others are still waiting for longer delays.
  armLongPresses(view);
}

} // namespace margelo::nitro::renderer
