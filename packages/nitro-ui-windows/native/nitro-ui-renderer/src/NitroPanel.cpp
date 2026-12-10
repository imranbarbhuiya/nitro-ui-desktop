#include "NativeElement.hpp"
#include <NitroUIRenderer/WinView.hpp>
#include <cmath>

namespace peers = winrt::Microsoft::UI::Xaml::Automation::Peers;
namespace provider = winrt::Microsoft::UI::Xaml::Automation::Provider;
using winrt::Windows::Foundation::Rect;
using winrt::Windows::Foundation::Size;

namespace {

/** The UIA peer of a tappable view: a Button with the Invoke pattern, named after the text inside it. */
struct NitroAutomationPeer : peers::FrameworkElementAutomationPeerT<NitroAutomationPeer, provider::IInvokeProvider> {
  using Base = peers::FrameworkElementAutomationPeerT<NitroAutomationPeer, provider::IInvokeProvider>;
  explicit NitroAutomationPeer(winrt::NitroWin::NitroPanel const& panel) : Base(panel), _panel(panel) {}

  peers::AutomationControlType GetAutomationControlTypeCore() const {
    return peers::AutomationControlType::Button;
  }
  winrt::hstring GetClassNameCore() const {
    return L"NitroUI.View";
  }
  winrt::hstring GetLocalizedControlTypeCore() const {
    return L"button";
  }
  winrt::hstring GetNameCore() const {
    if (auto* view = owner()) {
      return winrt::to_hstring(view->accessibleText());
    }
    return {};
  }
  bool IsControlElementCore() const {
    return true;
  }
  bool IsContentElementCore() const {
    return true;
  }
  winrt::Windows::Foundation::IInspectable GetPatternCore(peers::PatternInterface const& pattern) {
    if (pattern == peers::PatternInterface::Invoke) {
      return *this;
    }
    return Base::GetPatternCore(pattern);
  }
  void Invoke() {
    if (auto* view = owner(); view != nullptr && view->isTappable()) {
      view->fireTap();
    }
  }

private:
  margelo::nitro::renderer::WinView* owner() const {
    auto panel = _panel.get();
    return panel == nullptr ? nullptr : winrt::get_self<winrt::NitroWin::implementation::NitroPanel>(panel)->owner.load();
  }
  winrt::weak_ref<winrt::NitroWin::NitroPanel> _panel;
};

float finiteOr(float value, float fallback) {
  return std::isfinite(value) ? value : fallback;
}

} // namespace

namespace winrt::NitroWin::implementation {

Size NitroPanel::MeasureOverride(Size const& availableSize) {
  auto* view = owner.load();
  if (view == nullptr) {
    return {0, 0};
  }
  for (const auto& child : view->children()) {
    const auto& frame = child->frame();
    child->native().element.Measure(Size{static_cast<float>(frame.width), static_cast<float>(frame.height)});
  }
  if (view->fillsAvailableSize()) {
    return {finiteOr(availableSize.Width, 0), finiteOr(availableSize.Height, 0)};
  }
  const auto& frame = view->frame();
  return {static_cast<float>(frame.width), static_cast<float>(frame.height)};
}

Size NitroPanel::ArrangeOverride(Size const& finalSize) {
  auto* view = owner.load();
  if (view == nullptr) {
    return finalSize;
  }
  for (const auto& child : view->children()) {
    const auto& frame = child->frame();
    child->native().element.Arrange(
        Rect{static_cast<float>(frame.x), static_cast<float>(frame.y), static_cast<float>(frame.width), static_cast<float>(frame.height)});
  }
  return finalSize;
}

winrt::Microsoft::UI::Xaml::Automation::Peers::AutomationPeer NitroPanel::OnCreateAutomationPeer() {
  if (auto* view = owner.load(); view != nullptr && view->isTappable()) {
    return winrt::make<NitroAutomationPeer>(*this);
  }
  // No peer: UIA skips this container and exposes its children (labels) directly.
  return nullptr;
}

void NitroPanel::setHandCursor(bool hand) {
  using winrt::Microsoft::UI::Input::InputSystemCursor;
  using winrt::Microsoft::UI::Input::InputSystemCursorShape;
  ProtectedCursor(hand ? InputSystemCursor::Create(InputSystemCursorShape::Hand) : nullptr);
}

} // namespace winrt::NitroWin::implementation
