#pragma once

#include "NitroPanel.g.h"
#include <atomic>
#include <cstdint>
#include <vector>

namespace margelo::nitro::renderer {
class WinView;
}

namespace winrt::NitroWin::implementation {

struct NitroPanel : NitroPanelT<NitroPanel> {
  NitroPanel() = default;

  winrt::Windows::Foundation::Size MeasureOverride(winrt::Windows::Foundation::Size const& availableSize);
  winrt::Windows::Foundation::Size ArrangeOverride(winrt::Windows::Foundation::Size const& finalSize);
  winrt::Microsoft::UI::Xaml::Automation::Peers::AutomationPeer OnCreateAutomationPeer();

  /**
   The view this panel belongs to. Set on the UI thread when the view is created; cleared by `~WinView` on whatever
   thread finalizes the view (an atomic store, no XAML call), so layout and UIA never see a destroyed view.
   */
  std::atomic<margelo::nitro::renderer::WinView*> owner{nullptr};
  /** Which of the view's children this panel measures and arranges: a masked view splits them over two panels. */
  enum class Children : uint8_t { All, FirstOnly, AllButFirst };
  Children arranges = Children::All;
  /** A masked view's mask: drawn only as a mask, so its contents are not UI Automation content either. */
  bool hidesChildrenFromAutomation = false;
  /** A list row: a UI Automation list item named after the text in it, with its position (AutomationProperties). */
  bool listItem = false;
  /**
   The panel inside a container that has box shadows (ContainerView.cpp), which holds its children: the outer panel
   keeps the view's automation peer, so this one is never a button or a list item of its own.
   */
  bool content = false;
  /** An element besides the view's children: arranged at `rect`, or over the panel's whole size when `fills`. */
  struct Layer {
    winrt::Microsoft::UI::Xaml::UIElement element{nullptr};
    bool fills = true;
    winrt::Windows::Foundation::Rect rect{};
  };
  /** Box shadow images and a container's content panel (ContainerView.cpp), measured and arranged after the children. */
  std::vector<Layer> layers;
  bool arrangesChild(size_t index) const {
    return arranges == Children::All || (arranges == Children::FirstOnly) == (index == 0);
  }
  /** An explicit cursor takes precedence over the hand from a tap recognizer. */
  void setHandCursor(bool hand);
  void setInteractionCursor(const winrt::Microsoft::UI::Input::InputCursor& cursor);
  /** Tells UIA clients that the view gained or lost its tap recognizers or its interaction. UI thread. */
  void tappabilityChanged(bool tappable);

private:
  bool _handCursor = false;
  bool _hasInteractionCursor = false;
  bool _tappable = false;
};

} // namespace winrt::NitroWin::implementation

namespace winrt::NitroWin::factory_implementation {
struct NitroPanel : NitroPanelT<NitroPanel, implementation::NitroPanel> {};
} // namespace winrt::NitroWin::factory_implementation
