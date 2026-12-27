#pragma once
#include <NitroUIRenderer/WinGestureRecognizer.hpp>
#include <functional>
#include <utility>

namespace margelo::nitro::renderer {

/**
 A scroll view's `panGestureRecognizer`, so gesture relations in JavaScript can refer to it. Direct Manipulation scrolls a
 touch and takes the pointer from the app's gestures when it does, and a mouse scrolls with its wheel: this recognizer
 never leaves Possible and never competes. Disabling it stops user scrolling.
 */
class HybridScrollPanGestureRecognizer final : public WinGestureRecognizer {
public:
  explicit HybridScrollPanGestureRecognizer(std::function<void(bool)> enabledChanged) : _enabledChanged(std::move(enabledChanged)) {}

  void setIsEnabled(bool isEnabled) override {
    if (isEnabled != _enabled) {
      _enabled = isEnabled;
      _enabledChanged(isEnabled);
    }
  }

protected:
  bool allowsBegin(const std::shared_ptr<WinView>&) override {
    return false;
  }
  void notify(const std::shared_ptr<WinView>&) override {}

private:
  std::function<void(bool)> _enabledChanged;
};

} // namespace margelo::nitro::renderer
