#pragma once

#include "NitroPanel.g.h"
#include <atomic>
#include <cstdint>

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
  bool arrangesChild(size_t index) const {
    return arranges == Children::All || (arranges == Children::FirstOnly) == (index == 0);
  }
  /** UIElement.ProtectedCursor is protected: only the element itself may set it. */
  void setHandCursor(bool hand);
  /** Tells UIA clients that the view gained or lost its tap recognizers or its interaction. UI thread. */
  void tappabilityChanged(bool tappable);

private:
  bool _tappable = false;
};

} // namespace winrt::NitroWin::implementation

namespace winrt::NitroWin::factory_implementation {
struct NitroPanel : NitroPanelT<NitroPanel, implementation::NitroPanel> {};
} // namespace winrt::NitroWin::factory_implementation
