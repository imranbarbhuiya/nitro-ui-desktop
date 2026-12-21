#pragma once
#include <NitroUIRenderer/HybridContainerViewStub.hpp>
#include <NitroUIRenderer/WinView.hpp>
#include <vector>

namespace margelo::nitro::renderer {

/**
 A NitroPanel with background, linear gradient, border, corner radius and box shadows.

 The first box shadow moves the view's content into a panel of its own, as iOS moves it into a content view: that panel
 takes the children, the fill, the border, the corners and the clip, so `clipsToBounds` clips the content and not the
 shadow drawn around it. The outer panel keeps the element, its transforms, gestures and automation peer. The content
 panel stays when the shadows are removed, so turning a shadow on and off does not move the children again.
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

  const char* typeName() const override {
    return "ContainerView";
  }

  // For the self-test. UI thread only.
  /** Whether the content panel is in place (the view has had box shadows). */
  bool hasShadowContent() const;
  /** How many times the shadows were drawn since the view was created. */
  size_t shadowDraws() const {
    return _shadowDraws;
  }
  /** Containers whose box shadow XAML is alive: released with the view, on the UI thread. Any thread. */
  static size_t liveShadowContents();

protected:
  void frameChanged() override;
  void scaleChanged() override;
  void insertChildElement(uint32_t index, WinView& child) override;
  void removeChildElement(uint32_t index, WinView& child) override;
  void childLayoutChanged() override;

private:
  void installShadowContent();
  /** Draws the shadows again if what they depend on changed since they were last drawn (or always, with `force`). */
  void drawShadows(bool force);

  std::vector<BoxShadowOptions> _shadows;
  size_t _shadowDraws = 0;
};

} // namespace margelo::nitro::renderer
