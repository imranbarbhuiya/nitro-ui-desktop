#pragma once
#include <NitroUIRenderer/HybridGestureRecognizerSpec.hpp>
#include <cstddef>
#include <memory>
#include <optional>
#include <string>
#include <utility>

namespace margelo::nitro::renderer {

class WinView;
struct GestureTracker;

/** What JavaScript can say about two gestures of one press. See `GestureRelation` in NitroUI. */
enum class GestureRelationKind {
  RecognizeSimultaneously,
  RequireFailure,
  BeRequiredToFail,
};

/**
 What the Windows recognizers share: the `GestureRecognizer` members, and the hooks a view's pointer tracker
 (Gestures.cpp) drives them through. The tracker turns the view's XAML pointer events into recognizer states.
 UI thread only, like the pointer events behind them.
 */
class WinGestureRecognizer : public virtual HybridGestureRecognizerSpec {
public:
  double getNumberOfTouches() override {
    return static_cast<double>(_touches);
  }
  bool getIsEnabled() override {
    return _enabled;
  }
  void setIsEnabled(bool isEnabled) override {
    _enabled = isEnabled;
  }
  GestureRecognizerState getState() override {
    return _state;
  }
  /** Where the pointer (the contacts' centroid) of the latest press is in `inView`'s coordinates; it stays after the press. */
  Point location(const std::shared_ptr<HybridViewSpec>& inView) override;

protected:
  friend struct GestureTracker;
  friend class WinView;

  /** Asks the JS `gestureRecognizerShouldBegin`, if there is one. A throwing predicate is reported and declines. */
  virtual bool allowsBegin(const std::shared_ptr<WinView>& view) = 0;
  /** Calls the JS state callback (onTap, onLongPress, onPan) with the current state. */
  virtual void notify(const std::shared_ptr<WinView>& view) = 0;
  /** Asks this recognizer's JS callback for `kind` about `other`; false without one. A throwing callback is reported. */
  virtual bool relates(GestureRelationKind kind, const std::shared_ptr<WinGestureRecognizer>& other) {
    return false;
  }
  /** Gives up the attempt under way without a callback: it was Possible, and sits out the rest of the press. */
  virtual void fail() {
    _state = GestureRecognizerState::FAILED;
  }

  std::shared_ptr<WinGestureRecognizer> sharedRecognizer() {
    return std::dynamic_pointer_cast<WinGestureRecognizer>(shared_from_this());
  }

  bool isActive() const {
    return _state == GestureRecognizerState::BEGAN || _state == GestureRecognizerState::CHANGED;
  }
  /**
   A count or length from JS: NaN is reported and leaves `previous` in place, anything below `minimum` becomes
   `minimum`, as on macOS.
   */
  static double checked(double value, double minimum, const char* name, double previous);

  /** The view the recognizer is attached to. */
  std::weak_ptr<WinView> _view;
  /** The pointer in window points. */
  std::optional<std::pair<double, double>> _pointer;
  size_t _touches = 0;
  bool _enabled = true;
  GestureRecognizerState _state = GestureRecognizerState::POSSIBLE;
};

} // namespace margelo::nitro::renderer
