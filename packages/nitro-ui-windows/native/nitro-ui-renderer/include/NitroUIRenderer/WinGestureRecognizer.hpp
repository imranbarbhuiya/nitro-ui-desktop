#pragma once
#include <NitroUIRenderer/HybridGestureRecognizerSpec.hpp>
#include <cstddef>
#include <memory>
#include <string>

namespace margelo::nitro::renderer {

class WinView;
struct GestureTracker;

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

protected:
  friend struct GestureTracker;

  /** Asks the JS `gestureRecognizerShouldBegin`, if there is one. A throwing predicate is reported and declines. */
  virtual bool allowsBegin(const std::shared_ptr<WinView>& view) = 0;
  /** Calls the JS state callback (onTap, onLongPress, onPan) with the current state. */
  virtual void notify(const std::shared_ptr<WinView>& view) = 0;

  bool isActive() const {
    return _state == GestureRecognizerState::BEGAN || _state == GestureRecognizerState::CHANGED;
  }
  /**
   A count or length from JS: NaN is reported and leaves `previous` in place, anything below `minimum` becomes
   `minimum`, as on macOS.
   */
  static double checked(double value, double minimum, const char* name, double previous);

  size_t _touches = 0;
  bool _enabled = true;
  GestureRecognizerState _state = GestureRecognizerState::POSSIBLE;
};

} // namespace margelo::nitro::renderer
