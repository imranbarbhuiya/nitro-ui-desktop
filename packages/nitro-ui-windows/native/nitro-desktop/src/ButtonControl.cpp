#include "Controls.hpp"
#include "SheetHost.hpp"
#include <NitroDesktop/HybridDesktopButton.hpp>
#include <algorithm>
#include <vector>
#include <winrt/Windows.System.h>

namespace margelo::nitro::desktop {
namespace {

struct ButtonParts : ControlParts {
  /** For the `toggle` role; the content is a Button otherwise. */
  primitives::ToggleButton toggle{nullptr};
  primitives::ButtonBase::Click_revoker click;
  primitives::ToggleButton::Checked_revoker checked;
  primitives::ToggleButton::Unchecked_revoker unchecked;
  mux::Input::KeyboardAccelerator::Invoked_revoker enter;
};

/** Windows' critical color, which reads with white text in both themes. */
constexpr double kDestructive = 0xc42b1cffu;
constexpr double kOnDestructive = 0xffffffffu;
constexpr double kClear = 0;

using Owners = std::vector<std::weak_ptr<ControlView::Owner>>;
/** The `default` buttons there are. */
Owners& defaultButtons() {
  static auto& buttons = *new Owners();
  return buttons;
}

} // namespace

HybridDesktopButton::HybridDesktopButton() {
  auto parts = std::make_shared<ButtonParts>();
  parts->content = controls::Button();
  mount(parts);
  _minWidth = 24;
  rebuild();
}

void HybridDesktopButton::rebuild() {
  auto& parts = partsOf<ButtonParts>(*this);
  parts.enter.revoke();
  if (_role == DesktopButtonRole::TOGGLE) {
    primitives::ToggleButton toggle;
    parts.click.revoke();
    parts.checked = toggle.Checked(winrt::auto_revoke, userHandler(*this, [](HybridDesktopButton& self, auto&&) { self.toggled(); }));
    parts.unchecked = toggle.Unchecked(winrt::auto_revoke, userHandler(*this, [](HybridDesktopButton& self, auto&&) { self.toggled(); }));
    parts.toggle = toggle;
    parts.content = toggle;
    if (_variant == DesktopButtonVariant::DESTRUCTIVE) {
      toggle.Resources(colorResources({
          {L"ToggleButtonBackgroundChecked", kDestructive},
          {L"ToggleButtonBackgroundCheckedPointerOver", *faded(kDestructive, 0.9)},
          {L"ToggleButtonBackgroundCheckedPressed", *faded(kDestructive, 0.8)},
          {L"ToggleButtonForegroundChecked", kOnDestructive},
          {L"ToggleButtonForegroundCheckedPointerOver", kOnDestructive},
          {L"ToggleButtonForegroundCheckedPressed", kOnDestructive},
      }));
    } else if (_variant == DesktopButtonVariant::BORDERLESS) {
      toggle.Resources(colorResources({
          {L"ToggleButtonBackground", kClear},
          {L"ToggleButtonBackgroundDisabled", kClear},
          {L"ToggleButtonBorderBrush", kClear},
          {L"ToggleButtonBorderBrushPointerOver", kClear},
          {L"ToggleButtonBorderBrushPressed", kClear},
          {L"ToggleButtonBorderBrushDisabled", kClear},
      }));
    }
  } else {
    controls::Button button;
    parts.checked.revoke();
    parts.unchecked.revoke();
    parts.toggle = nullptr;
    parts.click = button.Click(winrt::auto_revoke, userHandler(*this, [](HybridDesktopButton& self, auto&&) { self.press(); }));
    parts.content = button;
    if (_variant == DesktopButtonVariant::DEFAULT || _variant == DesktopButtonVariant::DESTRUCTIVE) {
      button.Style(mux::Application::Current().Resources().Lookup(winrt::box_value(L"AccentButtonStyle")).as<mux::Style>());
    }
    if (_variant == DesktopButtonVariant::DESTRUCTIVE) {
      button.Resources(colorResources({
          {L"AccentButtonBackground", kDestructive},
          {L"AccentButtonBackgroundPointerOver", *faded(kDestructive, 0.9)},
          {L"AccentButtonBackgroundPressed", *faded(kDestructive, 0.8)},
          {L"AccentButtonForeground", kOnDestructive},
          {L"AccentButtonForegroundPointerOver", kOnDestructive},
          {L"AccentButtonForegroundPressed", kOnDestructive},
      }));
    } else if (_variant == DesktopButtonVariant::BORDERLESS) {
      button.Resources(colorResources({
          {L"ButtonBackground", kClear},
          {L"ButtonBackgroundDisabled", kClear},
          {L"ButtonBorderBrush", kClear},
          {L"ButtonBorderBrushPointerOver", kClear},
          {L"ButtonBorderBrushPressed", kClear},
          {L"ButtonBorderBrushDisabled", kClear},
      }));
    }
  }
  if (_variant == DesktopButtonVariant::DEFAULT) {
    // Enter presses it from anywhere in the window where no other control takes the key.
    mux::Input::KeyboardAccelerator enter;
    enter.Key(winrt::Windows::System::VirtualKey::Enter);
    parts.content.KeyboardAcceleratorPlacementMode(mux::Input::KeyboardAcceleratorPlacementMode::Hidden);
    // The window asks every accelerator, also those of hidden screens and under a sheet, and the first one ends that.
    parts.enter = enter.Invoked(winrt::auto_revoke, handler(*this, [](HybridDesktopButton& self, const mux::Input::KeyboardAcceleratorInvokedEventArgs& args) {
      args.Handled(true);
      auto& buttons = defaultButtons();
      std::erase_if(buttons, [](const auto& weak) { return weak.expired(); });
      for (const auto& weak : Owners(buttons)) {
        const auto owner = weak.lock();
        const auto view = owner ? owner->lock() : nullptr;
        if (view && static_cast<HybridDesktopButton&>(*view).pressAsDefault(self)) return;
      }
    }));
    parts.content.KeyboardAccelerators().Append(enter);
    auto& buttons = defaultButtons();
    if (std::none_of(buttons.begin(), buttons.end(), [&](const auto& weak) { return weak.lock() == handlerOwner(); })) buttons.push_back(handlerOwner());
  }
  parts.content.HorizontalAlignment(mux::HorizontalAlignment::Stretch);
  parts.content.VerticalAlignment(mux::VerticalAlignment::Stretch);
  applyContent();
  applyTint();
  showPressed();
  contentReplaced();
}

void HybridDesktopButton::applyContent() {
  const auto control = partsOf<ButtonParts>(*this).content.as<controls::ContentControl>();
  const auto metrics = metricsFor(_controlSize);
  const bool isInline = _variant == DesktopButtonVariant::INLINE;
  applyMetrics(control, metrics);
  control.Padding({_title.empty() ? metrics.padding / 2 : metrics.padding, 0, _title.empty() ? metrics.padding / 2 : metrics.padding, 0});
  if (_title.empty()) control.MinWidth(metrics.height);
  else control.ClearValue(mux::FrameworkElement::MinWidthProperty());
  if (isInline) control.CornerRadius(mux::CornerRadiusHelper::FromUniformRadius(metrics.height / 2));
  else control.ClearValue(controls::Control::CornerRadiusProperty());
  control.Content(labelContent(_title, _symbolName, metrics.fontSize, _accessibilityLabel.value_or(_symbolName.value_or(""))));
}

void HybridDesktopButton::applyControlSize() {
  applyContent();
}

void HybridDesktopButton::applyTint() {
  const auto& parts = partsOf<ButtonParts>(*this);
  if (parts.toggle) {
    const auto text = textColorOn(_tintColor);
    overrideBrushes(parts.content, {
        {{L"ToggleButtonBackgroundChecked"}, _tintColor},
        {{L"ToggleButtonBackgroundCheckedPointerOver"}, faded(_tintColor, 0.9)},
        {{L"ToggleButtonBackgroundCheckedPressed"}, faded(_tintColor, 0.8)},
        {{L"ToggleButtonForegroundChecked", L"ToggleButtonForegroundCheckedPointerOver", L"ToggleButtonForegroundCheckedPressed"}, text},
    });
    return;
  }
  if (_variant == DesktopButtonVariant::BORDERLESS) {
    overrideBrushes(parts.content, {
        {{L"ButtonForeground", L"ButtonForegroundPointerOver"}, _tintColor},
        {{L"ButtonForegroundPressed"}, faded(_tintColor, 0.8)},
    });
    return;
  }
  const auto text = textColorOn(_tintColor);
  overrideBrushes(parts.content, {
      {{L"ButtonBackground", L"AccentButtonBackground"}, _tintColor},
      {{L"ButtonBackgroundPointerOver", L"AccentButtonBackgroundPointerOver"}, faded(_tintColor, 0.9)},
      {{L"ButtonBackgroundPressed", L"AccentButtonBackgroundPressed"}, faded(_tintColor, 0.8)},
      {{L"ButtonForeground", L"ButtonForegroundPointerOver", L"ButtonForegroundPressed", L"AccentButtonForeground", L"AccentButtonForegroundPointerOver", L"AccentButtonForegroundPressed"}, text},
  });
}

void HybridDesktopButton::applyAccessibilityLabel() {
  // The content is an icon and a text, which UI Automation does not name the button after.
  const auto name = _accessibilityLabel ? *_accessibilityLabel : _title;
  mux::Automation::AutomationProperties::SetName(partsOf<ButtonParts>(*this).content, renderer::toHString(name));
  if (_title.empty()) applyContent();
}

void HybridDesktopButton::setTitle(const std::string& title) {
  if (title == _title) return;
  _title = title;
  applyContent();
  applyAccessibilityLabel();
  contentSizeChanged();
}

void HybridDesktopButton::setSymbolName(const std::optional<std::string>& symbolName) {
  if (symbolName == _symbolName) return;
  _symbolName = symbolName;
  applyContent();
  contentSizeChanged();
}

void HybridDesktopButton::setVariant(DesktopButtonVariant variant) {
  if (variant == _variant) return;
  _variant = variant;
  rebuild();
}

void HybridDesktopButton::setRole(DesktopButtonRole role) {
  if (role == _role) return;
  _role = role;
  rebuild();
}

void HybridDesktopButton::setPressed(bool pressed) {
  valueSet();
  _pressed = pressed;
  showPressed();
}

void HybridDesktopButton::showPressed() {
  if (const auto toggle = partsOf<ButtonParts>(*this).toggle) apply([&] { toggle.IsChecked(_pressed); });
}

void HybridDesktopButton::toggled() {
  const auto toggle = partsOf<ButtonParts>(*this).toggle;
  if (!toggle) return;
  const bool pressed = toggle.IsChecked() && toggle.IsChecked().Value();
  propose([&] { if (const auto listener = _onPressedChange) listener->callSync(pressed); }, [&] { showPressed(); });
  press();
}

bool HybridDesktopButton::pressAsDefault(HybridDesktopButton& other) {
  const auto& parts = partsOf<ButtonParts>(*this);
  if (_variant != DesktopButtonVariant::DEFAULT || _disabled || !getIsUserInteractionEnabled() || !renderer::SheetHost::isShown(parts.content) ||
      parts.content.XamlRoot() != partsOf<ButtonParts>(other).content.XamlRoot() || renderer::SheetHost::covered(parts.content)) return false;
  if (parts.toggle) parts.toggle.IsChecked(!_pressed);
  else press();
  return true;
}

void HybridDesktopButton::press() {
  if (const auto listener = _onPress) listener->callSync();
}

} // namespace margelo::nitro::desktop
