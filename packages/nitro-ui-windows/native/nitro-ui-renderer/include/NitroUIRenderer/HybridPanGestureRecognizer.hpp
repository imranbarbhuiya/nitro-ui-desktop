#pragma once
#include <NitroUIRenderer/HybridPanGestureRecognizerStub.hpp>
#include <NitroUIRenderer/WinGestureRecognizer.hpp>
#include <limits>
#include <memory>

namespace margelo::nitro::renderer {

/**
 Begins once the contacts' centroid has moved 10 points (well inside a tap's 45-point tolerance, so a wobbling click still reaches a
 tappable child), reports Changed as it moves and Ended when the last contact lifts. The deepest pan that agrees to
 begin claims the pointer; an ancestor's pan then fails. Translation and velocity are kept in window points and
 converted into the view `translation` and `velocity` are asked about, through its transforms.
 */
class HybridPanGestureRecognizer final : public HybridPanGestureRecognizerStub, public WinGestureRecognizer {
public:
  using ShouldBegin = Callback<bool(const std::shared_ptr<HybridPanGestureRecognizerSpec>&, const std::shared_ptr<HybridViewSpec>&)>;
  using Relation =
      Callback<bool(const std::shared_ptr<HybridPanGestureRecognizerSpec>&, const std::shared_ptr<HybridGestureRecognizerSpec>&)>;
  using OnPan = Callback<void(const std::shared_ptr<HybridPanGestureRecognizerSpec>&, const std::shared_ptr<HybridViewSpec>&)>;

  HybridPanGestureRecognizer() = default;

  double getMaximumNumberOfTouches() override {
    return _maxTouches;
  }
  void setMaximumNumberOfTouches(double value) override {
    _maxTouches = checked(value, 0, "maximumNumberOfTouches", _maxTouches);
  }
  double getMinimumNumberOfTouches() override {
    return _minTouches;
  }
  void setMinimumNumberOfTouches(double value) override {
    _minTouches = checked(value, 0, "minimumNumberOfTouches", _minTouches);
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
  std::optional<OnPan> getOnPan() override {
    return _onPan;
  }
  void setOnPan(const std::optional<OnPan>& value) override {
    _onPan = value;
  }
  /** The centroid's movement since the pan started, in `inParent`'s coordinates. */
  Point translation(const std::shared_ptr<HybridViewSpec>& inParent) override;
  /** The centroid's latest velocity in points per second, in `inParent`'s coordinates; zero once it rests. */
  Point velocity(const std::shared_ptr<HybridViewSpec>& inParent) override;

protected:
  bool allowsBegin(const std::shared_ptr<WinView>& view) override;
  bool relates(GestureRelationKind kind, const std::shared_ptr<WinGestureRecognizer>& other) override;
  void notify(const std::shared_ptr<WinView>& view) override;

private:
  friend struct GestureTracker;

  double _minTouches = 1;
  double _maxTouches = std::numeric_limits<double>::max();
  std::optional<ShouldBegin> _shouldBegin;
  std::optional<Relation> _simultaneously;
  std::optional<Relation> _requireFailure;
  std::optional<Relation> _requiredToFail;
  std::optional<OnPan> _onPan;
  // Window coordinates (points), set by the tracker.
  double _startX = 0;
  double _startY = 0;
  double _currentX = 0;
  double _currentY = 0;
  double _velocityX = 0;
  double _velocityY = 0;
};

} // namespace margelo::nitro::renderer
