#pragma once
#include <NitroUIRenderer/HybridContainerViewStub.hpp>
#include <NitroUIRenderer/WinView.hpp>
#include <chrono>
#include <cstdint>
#include <optional>
#include <utility>
#include <vector>

namespace margelo::nitro::renderer::shadows {
struct Plan;
}

namespace margelo::nitro::renderer {

/**
 A NitroPanel with background, linear gradient, border, corner radius and box shadows.

 The first box shadow moves the view's content into a panel of its own, as iOS moves it into a content view: that panel
 takes the children, the fill, the border, the corners and the clip, so `clipsToBounds` clips the content and not the
 shadow drawn around it. The outer panel keeps the element, its transforms, gestures and automation peer. The content
 panel stays when the shadows are removed, so turning a shadow on and off does not move the children again.

 The shadows are drawn into bitmaps once per change of what they depend on, as the view's panel arranges: after the
 layout pass that set the frame, before the frame is drawn, and never more than once a pass. A change of size alone
 draws nothing when the shadows can be sliced along it (BoxShadow.hpp), and views whose shadows have equal plans share
 their bitmaps.
 */
class HybridContainerView : public HybridContainerViewStub, public WinView {
public:
  HybridContainerView() : WinView(Kind::Container) {}
  ~HybridContainerView() override;

  void setBackgroundGradient(const LinearGradientOptions& gradient) override;
  void setBoxShadows(const std::vector<BoxShadowOptions>& shadows, const std::optional<bool>& renderEffectOnAndroid) override;
  void setCornerRadius(double cornerRadius) override;
  void setMaskedCorners(const std::vector<Corner>& maskedCorners) override;
  void setBorderWidth(const std::optional<double>& borderWidth) override;
  void setBackgroundColor(const std::optional<double>& color) override;
  void setBorderColor(const std::optional<double>& color) override;

  const char* typeName() const override {
    return "ContainerView";
  }

  // For the self-test. UI thread only.
  /** Whether the content panel is in place (the view has had box shadows). */
  bool hasShadowContent() const;
  /** How many times the shadows' bitmaps were drawn since the view was created. */
  size_t shadowDraws() const {
    return _shadowDraws;
  }
  /** Time spent drawing the shadows' bitmaps, in all and the longest draw, in milliseconds. */
  double shadowDrawMs() const {
    return _shadowDrawMs;
  }
  double longestShadowDrawMs() const {
    return _longestShadowDrawMs;
  }
  void resetLongestShadowDraw() {
    _longestShadowDrawMs = 0;
  }
  /** The outset bitmap's pixels when it was last drawn (not when it was shared). */
  uint32_t outsetShadowPixels() const;
  /** Bitmaps drawn, and bitmaps shared with another view's equal plan instead, in all views. UI thread. */
  static size_t shadowBitmapsDrawn();
  static size_t shadowBitmapsShared();
  /** The pixels wide and high a shadow bitmap of `width` by `height` points gets at `scale`, after the size limits. */
  static std::pair<uint32_t, uint32_t> shadowCanvasPixels(double width, double height, double scale, bool blurred);
  /** Whether the outset shadow shows as one image joined from its pieces (the view is transformed). */
  bool shadowShownJoined() const;
  /** While set, drawing a shadow throws, as running out of memory would. UI thread. */
  static void failShadowDrawsForTesting(bool fail);
  /** Containers whose box shadow XAML is alive: released with the view, on the UI thread. Any thread. */
  static size_t liveShadowContents();
  /** Shadows that failed to draw and were reported, in all views. Any thread. */
  static size_t shadowErrorsReported();

protected:
  void frameChanged() override;
  void scaleChanged() override;
  void themeChanged() override;
  void insertChildElement(uint32_t index, WinView& child) override;
  void removeChildElement(uint32_t index, WinView& child) override;
  void childLayoutChanged() override;

public:
  void arranging() override;
  void transformChanged() override;

private:
  void installShadowContent();
  /** What the shadows draw at the view's size, corners, border, fill and scale. */
  std::optional<shadows::Plan> shadowPlan();
  /** Something the shadows depend on changed: the next arrange pass draws them again, or arranges them for the new size. */
  void shadowsChanged();
  /** Draws the bitmaps, unless they still fit, and arranges them. */
  void drawShadows();
  /** Arranges the images for the view's size. */
  void placeShadows();

  std::vector<BoxShadowOptions> _shadows;
  /** The shadows changed since they were drawn. */
  bool _shadowsDirty = false;
  /** A shadow of this list failed to draw and was reported: it is not reported again until the list changes. */
  bool _shadowErrorReported = false;
  /** The size the shadows were last asked to follow. */
  std::pair<double, double> _shadowSize{-1, -1};
  /**
   When the view was last transformed (isTransformed), when its size last changed, and whether that change followed
   another within the time the shadows wait for it to settle (a live resize, not a single new size).
   */
  std::chrono::steady_clock::time_point _lastTransformed{};
  std::chrono::steady_clock::time_point _lastResized{};
  bool _resizedAgain = false;
  size_t _shadowDraws = 0;
  double _shadowDrawMs = 0;
  double _longestShadowDrawMs = 0;
};

} // namespace margelo::nitro::renderer
