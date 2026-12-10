#pragma once
#include <NitroUIRenderer/HybridGestureRecognizerStub.hpp>
#include <NitroUIRenderer/HybridTapGestureRecognizerStub.hpp>
#include <memory>

namespace margelo::nitro::renderer {

class WinView;

/** Fired by WinView on a pointer release inside the view, or by the UIA Invoke pattern. Single taps only. */
class HybridTapGestureRecognizer final : public HybridTapGestureRecognizerStub, public HybridGestureRecognizerStub {
public:
  using ShouldBegin = Callback<bool(const std::shared_ptr<HybridTapGestureRecognizerSpec>&, const std::shared_ptr<HybridViewSpec>&)>;
  using OnTap = Callback<void(const std::shared_ptr<HybridTapGestureRecognizerSpec>&, const std::shared_ptr<HybridViewSpec>&)>;

  HybridTapGestureRecognizer() = default;

  // GestureRecognizer
  double getNumberOfTouches() override {
    return _touches;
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

  // TapGestureRecognizer
  double getNumberOfTapsRequired() override {
    return _tapsRequired;
  }
  void setNumberOfTapsRequired(double value) override {
    _tapsRequired = value;
  }
  double getNumberOfTouchesRequired() override {
    return _touchesRequired;
  }
  void setNumberOfTouchesRequired(double value) override {
    _touchesRequired = value;
  }
  std::optional<ShouldBegin> getGestureRecognizerShouldBegin() override {
    return _shouldBegin;
  }
  void setGestureRecognizerShouldBegin(const std::optional<ShouldBegin>& value) override {
    _shouldBegin = value;
  }
  std::optional<OnTap> getOnTap() override {
    return _onTap;
  }
  void setOnTap(const std::optional<OnTap>& value) override {
    _onTap = value;
  }

  void setPressed(bool pressed) {
    _touches = pressed ? 1 : 0;
    if (pressed) {
      _state = GestureRecognizerState::POSSIBLE;
    }
  }
  void fire(const std::shared_ptr<WinView>& view);

private:
  double _touches = 0;
  bool _enabled = true;
  GestureRecognizerState _state = GestureRecognizerState::POSSIBLE;
  double _tapsRequired = 1;
  double _touchesRequired = 1;
  std::optional<ShouldBegin> _shouldBegin;
  std::optional<OnTap> _onTap;
};

} // namespace margelo::nitro::renderer
