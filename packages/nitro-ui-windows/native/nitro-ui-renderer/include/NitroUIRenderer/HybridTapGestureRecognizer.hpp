#pragma once
#include <NitroUIRenderer/HybridTapGestureRecognizerStub.hpp>
#include <NitroUIRenderer/WinGestureRecognizer.hpp>
#include <memory>

namespace margelo::nitro::renderer {

/**
 Recognized on the release of a primary press (left button, touch or pen) inside the view, when no other gesture
 claimed the pointer, or by the UI Automation Invoke pattern. Counts clicks within the system double-click time, and
 touch contacts, against `numberOfTapsRequired` and `numberOfTouchesRequired`.
 */
class HybridTapGestureRecognizer final : public HybridTapGestureRecognizerStub, public WinGestureRecognizer {
public:
  using ShouldBegin = Callback<bool(const std::shared_ptr<HybridTapGestureRecognizerSpec>&, const std::shared_ptr<HybridViewSpec>&)>;
  using Relation =
      Callback<bool(const std::shared_ptr<HybridTapGestureRecognizerSpec>&, const std::shared_ptr<HybridGestureRecognizerSpec>&)>;
  using OnTap = Callback<void(const std::shared_ptr<HybridTapGestureRecognizerSpec>&, const std::shared_ptr<HybridViewSpec>&)>;

  HybridTapGestureRecognizer() = default;

  double getNumberOfTapsRequired() override {
    return _tapsRequired;
  }
  void setNumberOfTapsRequired(double value) override {
    _tapsRequired = checked(value, 1, "numberOfTapsRequired", _tapsRequired);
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
  std::optional<OnTap> getOnTap() override {
    return _onTap;
  }
  void setOnTap(const std::optional<OnTap>& value) override {
    _onTap = value;
  }

  /**
   Asks shouldBegin, then calls onTap with the state Ended. Returns whether it fired; throws what the JS callbacks
   throw.
   */
  bool fire(const std::shared_ptr<WinView>& view);

protected:
  bool allowsBegin(const std::shared_ptr<WinView>& view) override;
  bool relates(GestureRelationKind kind, const std::shared_ptr<WinGestureRecognizer>& other) override;
  void notify(const std::shared_ptr<WinView>& view) override;

private:
  friend struct GestureTracker;

  double _tapsRequired = 1;
  double _touchesRequired = 1;
  std::optional<ShouldBegin> _shouldBegin;
  std::optional<Relation> _simultaneously;
  std::optional<Relation> _requireFailure;
  std::optional<Relation> _requiredToFail;
  std::optional<OnTap> _onTap;
};

} // namespace margelo::nitro::renderer
