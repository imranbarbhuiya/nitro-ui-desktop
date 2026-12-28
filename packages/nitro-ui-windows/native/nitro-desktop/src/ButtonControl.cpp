#include "Controls.hpp"
#include <NitroDesktop/HybridDesktopButton.hpp>
#include <winrt/Windows.System.h>

namespace margelo::nitro::desktop {
namespace {

struct ButtonParts : ControlParts {
  /** For the `toggle` role; the content is a Button otherwise. */
  primitives::ToggleButton toggle{nullptr};
  primitives::ButtonBase::Click_revoker click;
  primitives::ToggleButton::Checked_revoker checked;
  primitives::ToggleButton::Unchecked_revoker unchecked;
};

/** Windows' critical color, which reads with white text in both themes. */
constexpr double kDestructive = 0xc42b1cffu;
constexpr double kClear = 0;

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
  if (_role == DesktopButtonRole::TOGGLE) {
    primitives::ToggleButton toggle;
    parts.click.revoke();
    parts.checked = toggle.Checked(winrt::auto_revoke, userHandler(*this, [](HybridDesktopButton& self, auto&&) { self.toggled(); }));
    parts.unchecked = toggle.Unchecked(winrt::auto_revoke, userHandler(*this, [](HybridDesktopButton& self, auto&&) { self.toggled(); }));
    parts.toggle = toggle;
    parts.content = toggle;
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
    if (_variant == DesktopButtonVariant::DEFAULT) {
      // Enter presses it from anywhere in the window where no other control takes the key.
      mux::Input::KeyboardAccelerator enter;
      enter.Key(winrt::Windows::System::VirtualKey::Enter);
      button.KeyboardAcceleratorPlacementMode(mux::Input::KeyboardAcceleratorPlacementMode::Hidden);
      button.KeyboardAccelerators().Append(enter);
    }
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
        {{L"ButtonBackground", L"ButtonBackgroundDisabled", L"ButtonBorderBrush", L"ButtonBorderBrushPointerOver", L"ButtonBorderBrushPressed", L"ButtonBorderBrushDisabled"}, kClear},
        {{L"ButtonForeground", L"ButtonForegroundPointerOver"}, _tintColor},
        {{L"ButtonForegroundPressed"}, faded(_tintColor, 0.8)},
    });
    return;
  }
  const auto fill = _tintColor ? _tintColor : _variant == DesktopButtonVariant::DESTRUCTIVE ? std::optional(kDestructive) : std::nullopt;
  const auto text = textColorOn(fill);
  overrideBrushes(parts.content, {
      {{L"ButtonBackground", L"AccentButtonBackground"}, fill},
      {{L"ButtonBackgroundPointerOver", L"AccentButtonBackgroundPointerOver"}, faded(fill, 0.9)},
      {{L"ButtonBackgroundPressed", L"AccentButtonBackgroundPressed"}, faded(fill, 0.8)},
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

void HybridDesktopButton::press() {
  if (const auto listener = _onPress) listener->callSync();
}

} // namespace margelo::nitro::desktop
