#pragma once
#include <NitroUIRenderer/HybridMaskedViewStub.hpp>
#include <NitroUIRenderer/WinView.hpp>

namespace margelo::nitro::renderer {

/**
 A container whose first child is an alpha mask for the rest, its own background included. Both stay in the XAML tree
 (laid out, hit-tested and seen by UI Automation, the mask element excepted) inside a holder hidden at the Composition
 level; a sprite above them draws the content through a Composition mask brush built from visual surfaces of the two.
 The mask element takes no input, like a mask view on iOS.
 */
class HybridMaskedView final : public HybridMaskedViewStub, public WinView {
public:
  HybridMaskedView();
  ~HybridMaskedView() override;

  const char* typeName() const override {
    return "MaskedView";
  }

protected:
  void insertChildElement(uint32_t index, WinView& child) override;
  void removeChildElement(uint32_t index, WinView& child) override;
  void childrenChanged() override;
  void childLayoutChanged() override;
  void frameChanged() override;
};

} // namespace margelo::nitro::renderer
