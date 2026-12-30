#pragma once
#include <NitroUIRenderer/HybridPanGestureRecognizerStub.hpp>
#include <NitroUIRenderer/RelatedGestureRecognizer.hpp>
#include <limits>
#include <memory>

namespace margelo::nitro::renderer {

/**
 Begins once the contacts' centroid has moved 10 points (well inside a tap's 45-point tolerance, so a wobbling click still reaches a
 tappable child), reports Changed as it moves and Ended when the last contact lifts. The deepest pan that agrees to
 begin claims the pointer; an ancestor's pan then fails. Translation and velocity are kept in window points and
 converted into the view `translation` and `velocity` are asked about, through its transforms.
 */
class HybridPanGestureRecognizer final : public RelatedGestureRecognizer<HybridPanGestureRecognizerStub, HybridPanGestureRecognizerSpec> {
public:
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
  void notify(const std::shared_ptr<WinView>& view) override;

private:
  friend struct GestureTracker;

  double _minTouches = 1;
  double _maxTouches = std::numeric_limits<double>::max();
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
