#include "NativeElement.hpp"
#include <NitroUIRenderer/HybridMaskedView.hpp>
#include <winrt/Microsoft.UI.Composition.h>
#include <winrt/Microsoft.UI.Xaml.Hosting.h>
#include <array>
#include <vector>

namespace margelo::nitro::renderer {

namespace {

  namespace comp = winrt::Microsoft::UI::Composition;
  using winrt::Microsoft::UI::Xaml::Hosting::ElementCompositionPreview;
  using Panel = winrt::NitroWin::implementation::NitroPanel;

  /** The XAML and Composition objects of a masked view besides its panel. Released with the element, on the UI thread. */
  struct MaskLayers {
    /** Holds the content panel and the mask panel; its Composition visual is transparent. */
    mux::Controls::Grid holder{nullptr};
    /** Arranges the first child, the mask element. */
    winrt::NitroWin::NitroPanel mask{nullptr};
    comp::CompositionVisualSurface contentSurface{nullptr};
    comp::CompositionVisualSurface maskSurface{nullptr};
    comp::SpriteVisual sprite{nullptr};

    ~MaskLayers() {
      if (mask != nullptr) {
        // Like the content panel at release: a child view that outlives this one can join another parent.
        mask.Children().Clear();
      }
    }
  };

  MaskLayers& layers(NativeElement& native) {
    return *std::static_pointer_cast<MaskLayers>(native.extension);
  }

  /** Whether `panel` holds exactly `elements`, in order. */
  bool matches(const mux::Controls::Panel& panel, const std::vector<mux::UIElement>& elements) {
    const auto children = panel.Children();
    if (children.Size() != elements.size()) {
      return false;
    }
    for (uint32_t index = 0; index < children.Size(); ++index) {
      if (children.GetAt(index) != elements[index]) {
        return false;
      }
    }
    return true;
  }

} // namespace

HybridMaskedView::HybridMaskedView() : WinView(Kind::Container) {
  auto& native = this->native();
  auto state = std::make_shared<MaskLayers>();
  winrt::get_self<Panel>(native.panel)->arranges = Panel::Children::AllButFirst;

  auto mask = winrt::make<Panel>();
  winrt::get_self<Panel>(mask)->owner = this;
  winrt::get_self<Panel>(mask)->arranges = Panel::Children::FirstOnly;
  mask.IsHitTestVisible(false);
  mux::Automation::AutomationProperties::SetAccessibilityView(mask, mux::Automation::Peers::AccessibilityView::Raw);

  mux::Controls::Grid holder;
  holder.Children().Append(native.panel);
  holder.Children().Append(mask);
  mux::Controls::Grid root;
  root.Children().Append(holder);
  root.HorizontalAlignment(mux::HorizontalAlignment::Stretch);
  root.VerticalAlignment(mux::VerticalAlignment::Stretch);
  native.element = root;

  // Hidden for Composition only: XAML still renders the holder into the visual surfaces, lays it out and hit-tests it,
  // so the content takes input where it is drawn.
  ElementCompositionPreview::GetElementVisual(holder).Opacity(0);
  auto compositor = ElementCompositionPreview::GetElementVisual(root).Compositor();
  state->contentSurface = compositor.CreateVisualSurface();
  state->contentSurface.SourceVisual(ElementCompositionPreview::GetElementVisual(native.panel));
  state->maskSurface = compositor.CreateVisualSurface();
  state->maskSurface.SourceVisual(ElementCompositionPreview::GetElementVisual(mask));
  auto brush = compositor.CreateMaskBrush();
  brush.Source(compositor.CreateSurfaceBrush(state->contentSurface));
  brush.Mask(compositor.CreateSurfaceBrush(state->maskSurface));
  state->sprite = compositor.CreateSpriteVisual();
  state->sprite.Brush(brush);
  ElementCompositionPreview::SetElementChildVisual(root, state->sprite);

  state->holder = holder;
  state->mask = mask;
  native.extension = state;
}

HybridMaskedView::~HybridMaskedView() {
  // An atomic store, as ~WinView does for the content panel: layout and UIA stop reaching this view right away.
  if (auto& extension = native().extension; extension != nullptr) {
    winrt::get_self<Panel>(std::static_pointer_cast<MaskLayers>(extension)->mask)->owner = nullptr;
  }
}

void HybridMaskedView::insertChildElement(uint32_t, WinView&) {
  // childrenChanged() puts every element where it belongs.
}

void HybridMaskedView::removeChildElement(uint32_t, WinView& child) {
  const auto element = child.native().element;
  for (const mux::Controls::Panel panel : std::array<mux::Controls::Panel, 2>{native().panel, layers(native()).mask}) {
    uint32_t index = 0;
    if (panel.Children().IndexOf(element, index)) {
      panel.Children().RemoveAt(index);
    }
  }
}

void HybridMaskedView::childrenChanged() {
  auto& state = layers(native());
  std::vector<mux::UIElement> maskElements;
  std::vector<mux::UIElement> contentElements;
  for (const auto& child : children()) {
    (maskElements.empty() ? maskElements : contentElements).push_back(child->native().element);
  }
  if (matches(state.mask, maskElements) && matches(native().panel, contentElements)) {
    return;
  }
  // An element has one parent: take every child out of both panels before putting it back.
  state.mask.Children().Clear();
  native().panel.Children().Clear();
  for (const auto& element : maskElements) {
    state.mask.Children().Append(element);
  }
  for (const auto& element : contentElements) {
    native().panel.Children().Append(element);
  }
}

void HybridMaskedView::childLayoutChanged() {
  WinView::childLayoutChanged();
  layers(native()).mask.InvalidateMeasure();
}

void HybridMaskedView::frameChanged() {
  auto& state = layers(native());
  const winrt::Windows::Foundation::Numerics::float2 size{static_cast<float>(frame().width), static_cast<float>(frame().height)};
  state.contentSurface.SourceSize(size);
  state.maskSurface.SourceSize(size);
  state.sprite.Size(size);
  state.mask.InvalidateMeasure();
}

} // namespace margelo::nitro::renderer
