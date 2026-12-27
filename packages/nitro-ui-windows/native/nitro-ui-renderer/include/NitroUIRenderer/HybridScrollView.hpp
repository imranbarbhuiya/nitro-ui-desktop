#pragma once
#include <NitroUIRenderer/HybridScrollPanGestureRecognizer.hpp>
#include <NitroUIRenderer/HybridScrollViewStub.hpp>
#include <NitroUIRenderer/WinView.hpp>
#include <memory>
#include <optional>

namespace margelo::nitro::renderer {

/**
 A WinUI `ScrollViewer` scrolling its `ScrollViewContent`: the scrollable extent runs from zero to the content's far
 edges, like UIScrollView's `contentSize`. Mouse wheel, precision touchpad, touch and pen pan it; with focus (a click
 inside, Tab or UI Automation) the keyboard scrolls it too. `onScroll` gets every offset change on the UI thread.
 */
class HybridScrollView final : public HybridScrollViewStub, public WinView {
public:
  using OnScroll = Callback<void(const ScrollEvent&)>;

  HybridScrollView();

  bool getShowsVerticalScrollIndicator() override {
    return _showsVertical;
  }
  void setShowsVerticalScrollIndicator(bool shows) override;
  bool getShowsHorizontalScrollIndicator() override {
    return _showsHorizontal;
  }
  void setShowsHorizontalScrollIndicator(bool shows) override;
  ContentInsetAdjustmentBehavior getContentInsetAdjustmentBehavior() override {
    return _insetBehavior;
  }
  void setContentInsetAdjustmentBehavior(ContentInsetAdjustmentBehavior behavior) override {
    // A WinUI window has no safe area to add, so every behavior leaves the insets at zero.
    _insetBehavior = behavior;
  }
  std::optional<bool> getIsNestedScrollingEnabled() override {
    return _nestedScrolling;
  }
  void setIsNestedScrollingEnabled(const std::optional<bool>& enabled) override {
    // Android-only, as on iOS. ScrollViewer chains to scrolling parents at the end of its range anyway.
    _nestedScrolling = enabled;
  }
  void setOnScroll(const std::optional<OnScroll>& callback) override;
  std::shared_ptr<HybridGestureRecognizerSpec> getPanGestureRecognizer() override;

  const char* typeName() const override {
    return "ScrollView";
  }
  /** Sends the current offset to `onScroll` if it moved since the last call. UI thread. */
  void viewChanged();

protected:
  void frameChanged() override;

private:
  void updateScrollBars();
  /** Hooks the ScrollViewer's events, once: they need a weak reference, which the constructor cannot make. */
  void attachHandlers();

  bool _showsVertical = true;
  bool _showsHorizontal = true;
  ContentInsetAdjustmentBehavior _insetBehavior = ContentInsetAdjustmentBehavior::AUTOMATIC;
  std::optional<bool> _nestedScrolling;
  std::optional<OnScroll> _onScroll;
  std::shared_ptr<HybridScrollPanGestureRecognizer> _scrollPan;
  double _lastX = 0;
  double _lastY = 0;
};

} // namespace margelo::nitro::renderer
