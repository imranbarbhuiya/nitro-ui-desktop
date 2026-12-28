#include "ControlledText.hpp"
#include <NitroDesktop/HybridDesktopComboBox.hpp>
#include <algorithm>

namespace margelo::nitro::desktop {
namespace {
struct ComboParts : ControlParts {
  controls::ComboBox combo;
  /** The text box inside an editable ComboBox, attached once the ComboBox has made it. */
  std::shared_ptr<ControlledText> text;
  primitives::Selector::SelectionChanged_revoker changed;
  controls::ComboBox::TextSubmitted_revoker submitted;
  mux::FrameworkElement::Loaded_revoker comboLoaded;
};
} // namespace

HybridDesktopComboBox::HybridDesktopComboBox() {
  auto parts = std::make_shared<ComboParts>();
  const auto with = [owner = handlerOwner()](auto body) {
    return [owner, body](auto&&... args) {
      if (const auto self = owner->lock()) body(static_cast<HybridDesktopComboBox&>(*self), args...);
    };
  };
  parts->text = std::make_shared<ControlledText>(ControlledText::Listener{
      with([](HybridDesktopComboBox& self, const std::string& text) {
        self._typed = true;
        self.change(text);
      }),
      with([](HybridDesktopComboBox& self) {
        if (std::exchange(self._typed, false)) self.submit();
        self.showValue();
      }),
      [owner = handlerOwner()](winrt::Windows::System::VirtualKey key) {
        const auto self = owner->lock();
        if (!self || key != winrt::Windows::System::VirtualKey::Enter) return false;
        auto& combo = static_cast<HybridDesktopComboBox&>(*self);
        // Enter in the open list picks the highlighted item.
        if (partsOf<ComboParts>(combo).combo.IsDropDownOpen()) return false;
        combo._typed = false;
        combo.submit();
        return true;
      },
  });
  const auto combo = parts->combo;
  combo.HorizontalAlignment(mux::HorizontalAlignment::Stretch);
  combo.VerticalAlignment(mux::VerticalAlignment::Center);
  parts->changed = combo.SelectionChanged(winrt::auto_revoke, userHandler(*this, [](HybridDesktopComboBox& self, auto&&) {
    if (const auto index = indexFrom(partsOf<ComboParts>(self).combo.SelectedIndex(), self._items.size())) {
      const auto item = self._items[*index];
      partsOf<ComboParts>(self).text->expect(item);
      self.change(item);
    }
  }));
  // Text that is no item would become a selected item of its own. JS has it already.
  parts->submitted = combo.TextSubmitted(winrt::auto_revoke, [](auto&&, const controls::ComboBoxTextSubmittedEventArgs& args) { args.Handled(true); });
  parts->comboLoaded = combo.Loaded(winrt::auto_revoke, handler(*this, [](HybridDesktopComboBox& self, auto&&) { self.attachText(); }));
  parts->content = combo;
  _minWidth = 160;
  mount(parts);
  combo.IsEditable(_editable);
  applyControlSize();
}

void HybridDesktopComboBox::attachText() {
  auto& parts = partsOf<ComboParts>(*this);
  if (!parts.combo.IsEditable()) return;
  if (const auto box = templatePart(parts.combo, L"EditableText").try_as<controls::TextBox>()) {
    parts.text->attach(box);
    showValue();
  }
}

void HybridDesktopComboBox::applyControlSize() {
  const auto metrics = metricsFor(_controlSize);
  applyMetrics(partsOf<ComboParts>(*this).combo, metrics);
}

void HybridDesktopComboBox::showValue() {
  auto& parts = partsOf<ComboParts>(*this);
  const bool editable = parts.combo.IsEditable();
  apply([&] {
    const auto found = std::find(_items.begin(), _items.end(), _value);
    const int32_t index = found == _items.end() ? -1 : static_cast<int32_t>(found - _items.begin());
    if (parts.combo.SelectedIndex() != index) parts.combo.SelectedIndex(index);
    // A value that is no item shows as the placeholder of a ComboBox without a text box.
    const auto& hint = !editable && index < 0 && !_value.empty() ? _value : _placeholder.value_or("");
    parts.combo.PlaceholderText(renderer::toHString(hint));
    if (editable && parts.text->box()) parts.text->write(_value);
  });
}

void HybridDesktopComboBox::change(const std::string& text) {
  if (_disabled || text == _value) return;
  // A rejected edit stays until editing ends (ControlledText).
  const bool typing = _typed && partsOf<ComboParts>(*this).text->isEditing();
  propose([&] { if (const auto listener = _onValueChange) listener->callSync(text); }, [&] { if (!typing) showValue(); });
}

void HybridDesktopComboBox::submit() {
  if (_disabled) return;
  const auto text = partsOf<ComboParts>(*this).text->text();
  change(text);
  if (const auto listener = _onSubmit) listener->callSync(text);
}

void HybridDesktopComboBox::setItems(const std::vector<std::string>& items) {
  if (items == _items) return;
  _items = items;
  auto& parts = partsOf<ComboParts>(*this);
  apply([&] {
    const auto list = parts.combo.Items();
    list.Clear();
    for (const auto& item : items) list.Append(winrt::box_value(renderer::toHString(item)));
  });
  // While the user types, the text box keeps their text.
  if (!parts.text->isEditing()) showValue();
  contentSizeChanged();
}

void HybridDesktopComboBox::setValue(const std::string& value) {
  valueSet();
  _value = value;
  auto& parts = partsOf<ComboParts>(*this);
  parts.text->setValue(value);
  // Selecting the item would select all of the text being typed.
  if (!_typed || !parts.text->isEditing()) showValue();
}

void HybridDesktopComboBox::setPlaceholder(const std::optional<std::string>& placeholder) {
  _placeholder = placeholder;
  showValue();
}

void HybridDesktopComboBox::setCompletes(bool completes) {
  _completes = completes;
  partsOf<ComboParts>(*this).combo.IsTextSearchEnabled(completes);
}

void HybridDesktopComboBox::setEditable(bool editable) {
  if (editable == _editable) return;
  _editable = editable;
  applyEnabled();
}

void HybridDesktopComboBox::applyEnabled() {
  const auto& combo = partsOf<ComboParts>(*this).combo;
  combo.IsEnabled(!_disabled);
  // WinUI shows nothing in a disabled text field whose text is no item.
  combo.IsEditable(_editable && !_disabled);
  attachText();
  showValue();
}

} // namespace margelo::nitro::desktop
