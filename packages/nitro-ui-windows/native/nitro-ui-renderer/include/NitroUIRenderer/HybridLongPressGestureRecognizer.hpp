#pragma once
#include <NitroUIRenderer/HybridLongPressGestureRecognizerStub.hpp>
#include <NitroUIRenderer/WinGestureRecognizer.hpp>
#include <memory>

namespace margelo::nitro::renderer {

/**
 Begins once the required contacts have been held for `minimumPressDuration` without moving more than
 `allowableMovement`, then reports Changed as they move and Ended when they lift. A mouse or pen is one contact; only
 the primary button and the pen tip press, so a right click or the pen barrel button never starts a long press. When
 a scroll view takes over a touch, or another gesture claims the pointer, an active long press is Cancelled.
 */
class HybridLongPressGestureRecognizer final : public HybridLongPressGestureRecognizerStub, public WinGestureRecognizer {
public:
  using ShouldBegin = Callback<bool(const std::shared_ptr<HybridLongPressGestureRecognizerSpec>&, const std::shared_ptr<HybridViewSpec>&)>;
  using Relation =
      Callback<bool(const std::shared_ptr<HybridLongPressGestureRecognizerSpec>&, const std::shared_ptr<HybridGestureRecognizerSpec>&)>;
  using OnLongPress = Callback<void(const std::shared_ptr<HybridLongPressGestureRecognizerSpec>&, const std::shared_ptr<HybridViewSpec>&)>;

  HybridLongPressGestureRecognizer() = default;

  double getMinimumPressDuration() override {
    return _duration;
  }
  void setMinimumPressDuration(double value) override {
    _duration = checked(value, 0, "minimumPressDuration", _duration);
  }
  double getAllowableMovement() override {
    return _movement;
  }
  void setAllowableMovement(double value) override {
    _movement = checked(value, 0, "allowableMovement", _movement);
  }
  double getNumberOfTapsRequired() override {
    return _tapsRequired;
  }
  void setNumberOfTapsRequired(double value) override {
    _tapsRequired = checked(value, 0, "numberOfTapsRequired", _tapsRequired);
  }
  double getNumberOfTouchesRequired() override {
    return _touchesRequired;
  }
  void setNumberOfTouchesRequired(double value) override {
    _touchesRequired = checked(value, 1, "numberOfTouchesRequired", _touchesRequired);
  }
  std::optional<ShouldBegin> getGestureRecognizerShouldBegin() override {
    return _shouldBegin;
  }
  void setGestureRecognizerShouldBegin(const std::optional<ShouldBegin>& value) override {
    _shouldBegin = value;
  }
  std::optional<Relation> getShouldRecognizeSimultaneouslyWith() override {
    return _simultaneously;
  }
  void setShouldRecognizeSimultaneouslyWith(const std::optional<Relation>& value) override {
    _simultaneously = value;
  }
  std::optional<Relation> getShouldRequireFailureOf() override {
    return _requireFailure;
  }
  void setShouldRequireFailureOf(const std::optional<Relation>& value) override {
    _requireFailure = value;
  }
  std::optional<Relation> getShouldBeRequiredToFailBy() override {
    return _requiredToFail;
  }
  void setShouldBeRequiredToFailBy(const std::optional<Relation>& value) override {
    _requiredToFail = value;
  }
  std::optional<OnLongPress> getOnLongPress() override {
    return _onLongPress;
  }
  void setOnLongPress(const std::optional<OnLongPress>& value) override {
    _onLongPress = value;
  }

protected:
  bool allowsBegin(const std::shared_ptr<WinView>& view) override;
  bool relates(GestureRelationKind kind, const std::shared_ptr<WinGestureRecognizer>& other) override;
  void notify(const std::shared_ptr<WinView>& view) override;
  void fail() override {
    WinGestureRecognizer::fail();
    _heldSince = -1;
  }

private:
  friend struct GestureTracker;

  double _duration = 0.5;
  double _movement = 10;
  double _tapsRequired = 0;
  double _touchesRequired = 1;
  std::optional<ShouldBegin> _shouldBegin;
  std::optional<Relation> _simultaneously;
  std::optional<Relation> _requireFailure;
  std::optional<Relation> _requiredToFail;
  std::optional<OnLongPress> _onLongPress;
  /** When the required contacts were all down, in milliseconds of the steady clock; negative while they are not. */
  double _heldSince = -1;
  /** Its delay is over, but a gesture it requires to fail has not failed yet: tried again as the press goes on. */
  bool _waiting = false;
};

} // namespace margelo::nitro::renderer
