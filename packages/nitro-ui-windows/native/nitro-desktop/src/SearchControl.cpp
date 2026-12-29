#include "ControlledText.hpp"
#include "SearchBox.hpp"
#include <NitroDesktop/HybridDesktopSearchField.hpp>

namespace margelo::nitro::desktop {

SearchBox::SearchBox(ControlledText::Listener listener, std::function<void()> onClear)
    : text(std::make_shared<ControlledText>(std::move(listener))) {
  icon.Glyph(L"\uE721");
  icon.IsHitTestVisible(false);
  icon.IsTextScaleFactorEnabled(false);
  icon.HorizontalAlignment(mux::HorizontalAlignment::Right);
  icon.VerticalAlignment(mux::VerticalAlignment::Center);
  icon.Style(themeStyle(L"FontIcon", {{L"Foreground", L"TextFillColorSecondaryBrush"}}));
  box.VerticalAlignment(mux::VerticalAlignment::Center);
  root.Children().Append(box);
  root.Children().Append(icon);
  text->attach(box);
  // The text box puts its clear button where the icon is.
  _changed = box.TextChanged(winrt::auto_revoke, [icon = icon](const winrt::Windows::Foundation::IInspectable& sender, auto&&) {
    icon.Visibility(sender.as<controls::TextBox>().Text().empty() ? mux::Visibility::Visible : mux::Visibility::Collapsed);
  });
  _loaded = box.Loaded(winrt::auto_revoke, [this, onClear = std::move(onClear)](auto&&, auto&&) {
    if (const auto button = templatePart(box, L"DeleteButton").try_as<primitives::ButtonBase>()) {
      _clear = button.Click(winrt::auto_revoke, [this, onClear](auto&&, auto&&) {
        try {
          // The text box empties itself: `onClear` reports that.
          text->expect("");
          onClear();
        } catch (...) {
          reportError();
        }
      });
    }
  });
}

void SearchBox::setSize(ControlSize size) {
  const auto metrics = metricsFor(size);
  applyMetrics(box, metrics);
  box.Padding({10, std::max(0.0, (metrics.height - 2 - metrics.fontSize * 1.36) / 2), 6, 0});
  icon.FontSize(metrics.fontSize - 2);
  icon.Margin({0, 0, 10, 0});
}

namespace {
struct SearchParts : ControlParts {
  SearchParts(ControlledText::Listener listener, std::function<void()> onClear) : search(std::move(listener), std::move(onClear)) {
    content = search.root;
  }
  SearchBox search;
};
} // namespace

HybridDesktopSearchField::HybridDesktopSearchField() {
  const auto with = [owner = handlerOwner()](auto body) {
    return [owner, body](auto&&... args) {
      const auto self = owner->lock();
      return self ? body(static_cast<HybridDesktopSearchField&>(*self), args...) : decltype(body(static_cast<HybridDesktopSearchField&>(*self), args...))();
    };
  };
  using winrt::Windows::System::VirtualKey;
  auto parts = std::make_shared<SearchParts>(
      ControlledText::Listener{
          with([](HybridDesktopSearchField& self, const std::string& text) {
            // With `sendsWholeSearchString`, the value is sent on Enter or by the clear button.
            if (!self._sendsWholeSearchString) self.change(text);
          }),
          nullptr,
          with([](HybridDesktopSearchField& self, VirtualKey key) {
            if (key == VirtualKey::Enter) self.submit();
            else if (key == VirtualKey::Escape) self.cancel();
            else return false;
            return true;
          }),
      },
      with([](HybridDesktopSearchField& self) { self.cancel(); }));
  _minWidth = 180;
  mount(parts);
  applyControlSize();
}

void HybridDesktopSearchField::applyControlSize() {
  partsOf<SearchParts>(*this).search.setSize(_controlSize);
}

void HybridDesktopSearchField::applyEnabled() {
  partsOf<SearchParts>(*this).search.box.IsEnabled(!_disabled);
}

void HybridDesktopSearchField::applyAccessibilityLabel() {
  mux::Automation::AutomationProperties::SetName(partsOf<SearchParts>(*this).search.box, renderer::toHString(_accessibilityLabel.value_or(_placeholder.value_or("Search"))));
}

void HybridDesktopSearchField::change(const std::string& text) {
  if (_disabled || text == _value) return;
  // A rejected edit stays until editing ends (ControlledText).
  propose([&] { if (const auto listener = _onValueChange) partsOf<SearchParts>(*this).search.text->ask([&] { listener->callSync(text); }); },
          [&] { if (const auto field = partsOf<SearchParts>(*this).search.text; !field->isEditing()) field->showValue(); });
}

void HybridDesktopSearchField::submit() {
  if (_disabled) return;
  const auto field = partsOf<SearchParts>(*this).search.text;
  const auto text = field->text();
  if (_sendsWholeSearchString) change(text);
  const auto listener = _onSubmit;
  if (!listener) return;
  if (_sendsWholeSearchString) listener->callSync(text);
  else field->afterAnswer(text, [listener](const std::string& text) { listener->callSync(text); });
}

void HybridDesktopSearchField::cancel() {
  if (_disabled) return;
  partsOf<SearchParts>(*this).search.text->settle();
  // Text that was never sent is not in the value, so JS has nothing to change.
  partsOf<SearchParts>(*this).search.text->write("");
  change("");
  if (const auto listener = _onCancel) listener->callSync();
}

void HybridDesktopSearchField::setValue(const std::string& value) {
  valueSet();
  _value = value;
  partsOf<SearchParts>(*this).search.text->setValue(value);
}

void HybridDesktopSearchField::setPlaceholder(const std::optional<std::string>& placeholder) {
  _placeholder = placeholder;
  partsOf<SearchParts>(*this).search.box.PlaceholderText(renderer::toHString(placeholder.value_or("")));
  applyAccessibilityLabel();
}

void HybridDesktopSearchField::setSendsWholeSearchString(bool sendsWholeSearchString) {
  _sendsWholeSearchString = sendsWholeSearchString;
}

bool HybridDesktopSearchField::focus() {
  return partsOf<SearchParts>(*this).search.box.Focus(mux::FocusState::Programmatic);
}

} // namespace margelo::nitro::desktop
