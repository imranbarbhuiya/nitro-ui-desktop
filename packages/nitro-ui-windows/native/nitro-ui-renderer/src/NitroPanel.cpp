#include "LayoutRequests.hpp"
#include "NativeElement.hpp"
#include "SheetHost.hpp"
#include <NitroUIRenderer/WinView.hpp>
#include <algorithm>
#include <cmath>

namespace peers = winrt::Microsoft::UI::Xaml::Automation::Peers;
namespace provider = winrt::Microsoft::UI::Xaml::Automation::Provider;
using winrt::Windows::Foundation::Rect;
using winrt::Windows::Foundation::Size;

namespace {

/**
 The UIA peer of a container. A tappable one is a Button with the Invoke pattern, named after the text inside it; any
 other is a group that is neither a control nor content, so the control view skips it and shows its children. It asks
 the view every time, so it follows tappability changes (NitroPanel::tappabilityChanged tells UIA clients about them).
 Under an open sheet (SheetHost.hpp) a view is out of reach, as a dialog's owner is: its children leave the UIA tree, and
 an Invoke through a reference a client kept fails as on a disabled element.
 */
struct NitroAutomationPeer : peers::FrameworkElementAutomationPeerT<NitroAutomationPeer, provider::IInvokeProvider> {
  using Base = peers::FrameworkElementAutomationPeerT<NitroAutomationPeer, provider::IInvokeProvider>;
  explicit NitroAutomationPeer(winrt::NitroWin::NitroPanel const& panel) : Base(panel), _panel(panel) {}

  peers::AutomationControlType GetAutomationControlTypeCore() const {
    if (listItem()) {
      return peers::AutomationControlType::ListItem;
    }
    return tappable() ? peers::AutomationControlType::Button : peers::AutomationControlType::Group;
  }
  winrt::hstring GetClassNameCore() const {
    return L"NitroUI.View";
  }
  winrt::hstring GetLocalizedControlTypeCore() const {
    if (listItem()) {
      return L"list item";
    }
    return tappable() ? L"button" : L"group";
  }
  winrt::hstring GetNameCore() const {
    if (auto* view = owner(); view != nullptr && !content() && (view->isTappable() || listItem())) {
      return winrt::to_hstring(view->accessibleText());
    }
    return {};
  }
  bool IsControlElementCore() const {
    return tappable() || listItem();
  }
  bool IsContentElementCore() const {
    return tappable() || listItem();
  }
  winrt::Windows::Foundation::IInspectable GetPatternCore(peers::PatternInterface const& pattern) {
    if (pattern == peers::PatternInterface::Invoke && tappable()) {
      return *this;
    }
    return Base::GetPatternCore(pattern);
  }
  winrt::Windows::Foundation::Collections::IVector<peers::AutomationPeer> GetChildrenCore() {
    auto panel = _panel.get();
    if (panel != nullptr && (winrt::get_self<winrt::NitroWin::implementation::NitroPanel>(panel)->hidesChildrenFromAutomation ||
                             margelo::nitro::renderer::SheetHost::covered(panel))) {
      return winrt::single_threaded_vector<peers::AutomationPeer>();
    }
    return Base::GetChildrenCore();
  }
  bool IsEnabledCore() const {
    auto panel = _panel.get();
    return panel == nullptr || !margelo::nitro::renderer::SheetHost::covered(panel);
  }
  void Invoke() {
    if (auto panel = _panel.get(); panel != nullptr && margelo::nitro::renderer::SheetHost::covered(panel)) {
      // UIA_E_ELEMENTNOTENABLED
      throw winrt::hresult_error(static_cast<winrt::hresult>(0x80040200), L"The view is under an open sheet.");
    }
    if (auto* view = owner(); view != nullptr && view->isTappable()) {
      view->fireTap();
    }
  }

private:
  bool listItem() const {
    auto panel = _panel.get();
    return panel != nullptr && winrt::get_self<winrt::NitroWin::implementation::NitroPanel>(panel)->listItem;
  }
  bool tappable() const {
    auto* view = owner();
    return view != nullptr && view->isTappable() && !content();
  }
  /** A content panel: the outer panel is the view's button, not this one. */
  bool content() const {
    auto panel = _panel.get();
    return panel != nullptr && winrt::get_self<winrt::NitroWin::implementation::NitroPanel>(panel)->content;
  }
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
  // The passes native views asked for (WinView::invalidateLayout) run here, before this frame's layout reads the frames
  // they apply. Nothing to do when none did.
  margelo::nitro::renderer::LayoutRequests::runFromLayout();
  auto* view = owner.load();
  if (view == nullptr) {
    return {0, 0};
  }
  const winrt::NitroWin::NitroPanel self = *this;
  const auto& children = view->children();
  for (size_t index = 0; index < children.size(); ++index) {
    if (!arrangesChild(index)) {
      continue;
    }
    const auto& child = children[index];
    // A child shown elsewhere (a stack's modal screen, in its sheet) is not this panel's to lay out.
    if (child->native().element.Parent() != self) {
      continue;
    }
    const auto& frame = child->frame();
    child->native().element.Measure(Size{static_cast<float>(frame.width), static_cast<float>(frame.height)});
  }
  const auto measureLayers = [&](Size size) {
    for (const auto& layer : layers) {
      layer.element.Measure(layer.fills ? size : Size{layer.rect.Width, layer.rect.Height});
    }
    return size;
  };
  if (view->fillsAvailableSize()) {
    return measureLayers({finiteOr(availableSize.Width, 0), finiteOr(availableSize.Height, 0)});
  }
  if (view->sizesToChildren()) {
    // The scrollable extent, as UIScrollView's contentSize: from zero to the content's far edges.
    double width = 0;
    double height = 0;
    for (const auto& child : view->children()) {
      const auto& frame = child->frame();
      width = std::max(width, frame.x + frame.width);
      height = std::max(height, frame.y + frame.height);
    }
    return measureLayers({static_cast<float>(width), static_cast<float>(height)});
  }
  const auto& frame = view->frame();
  return measureLayers({static_cast<float>(frame.width), static_cast<float>(frame.height)});
}

Size NitroPanel::ArrangeOverride(Size const& finalSize) {
  auto* view = owner.load();
  if (view == nullptr) {
    return finalSize;
  }
  if (!content) {
    // The view's own panel, not a container's content panel (which has the same owner).
    view->arranging();
  }
  const winrt::NitroWin::NitroPanel self = *this;
  const auto& children = view->children();
  for (size_t index = 0; index < children.size(); ++index) {
    if (!arrangesChild(index)) {
      continue;
    }
    const auto& child = children[index];
    if (child->native().element.Parent() != self) {
      continue;
    }
    const auto& frame = child->frame();
    child->native().element.Arrange(
        Rect{static_cast<float>(frame.x), static_cast<float>(frame.y), static_cast<float>(frame.width), static_cast<float>(frame.height)});
  }
  for (const auto& layer : layers) {
    layer.element.Arrange(layer.fills ? Rect{0, 0, finalSize.Width, finalSize.Height} : layer.rect);
  }
  return finalSize;
}

winrt::Microsoft::UI::Xaml::Automation::Peers::AutomationPeer NitroPanel::OnCreateAutomationPeer() {
  // Every container gets a peer, tappable or not: XAML asks for it once, and the view may become tappable later.
  return winrt::make<NitroAutomationPeer>(*this);
}

void NitroPanel::tappabilityChanged(bool tappable) {
  if (tappable == _tappable) {
    return;
  }
  const bool was = _tappable;
  _tappable = tappable;
  auto peer = peers::FrameworkElementAutomationPeer::FromElement(*this);
  if (peer == nullptr) {
    // No UIA client asked for this element yet: there is nothing cached to update.
    return;
  }
  using winrt::Microsoft::UI::Xaml::Automation::AutomationElementIdentifiers;
  const auto type = [](bool button) {
    return static_cast<int32_t>(button ? peers::AutomationControlType::Button : peers::AutomationControlType::Group);
  };
  peer.RaisePropertyChangedEvent(AutomationElementIdentifiers::ControlTypeProperty(), winrt::box_value(type(was)), winrt::box_value(type(tappable)));
  peer.RaisePropertyChangedEvent(AutomationElementIdentifiers::IsControlElementProperty(), winrt::box_value(was), winrt::box_value(tappable));
  if (auto parent = peer.Navigate(peers::AutomationNavigationDirection::Parent).try_as<peers::AutomationPeer>()) {
    // The control view now shows (or hides) this element instead of its children.
    parent.RaiseStructureChangedEvent(peers::AutomationStructureChangeType::ChildrenInvalidated, nullptr);
  }
}

void NitroPanel::setHandCursor(bool hand) {
  _handCursor = hand;
  if (_hasInteractionCursor) return;
  using winrt::Microsoft::UI::Input::InputSystemCursor;
  using winrt::Microsoft::UI::Input::InputSystemCursorShape;
  ProtectedCursor(hand ? InputSystemCursor::Create(InputSystemCursorShape::Hand) : nullptr);
}

void NitroPanel::setInteractionCursor(const winrt::Microsoft::UI::Input::InputCursor& cursor) {
  _hasInteractionCursor = cursor != nullptr;
  if (cursor) ProtectedCursor(cursor);
  else setHandCursor(_handCursor);
}

} // namespace winrt::NitroWin::implementation
