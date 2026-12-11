#pragma once
#include <NitroUIRenderer/HybridScrollViewContentStub.hpp>
#include <NitroUIRenderer/WinView.hpp>

namespace margelo::nitro::renderer {

/**
 The one child of a `ScrollView`: a container whose frame is the scrollable content. The scroll view's extent runs
 from zero to the far edges of this frame, so a margin before the content stays reachable.
 */
class HybridScrollViewContent final : public HybridScrollViewContentStub, public WinView {
public:
  HybridScrollViewContent() : WinView(Kind::Container) {}

  const char* typeName() const override {
    return "ScrollViewContent";
  }
};

} // namespace margelo::nitro::renderer
