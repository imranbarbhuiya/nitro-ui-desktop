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
  controls::ComboBox::DropDownOpened_revoker opened;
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
        self._synced = false;
        self.change(text);
        // Without completion WinUI does not follow the typing, and would complete the text once the list closes.
        if (!self._completes) self.select(text);
      }),
      with([](HybridDesktopComboBox& self) { self.endEditing(); }),
      [owner = handlerOwner()](winrt::Windows::System::VirtualKey key) {
        const auto self = owner->lock();
        if (!self) return false;
        auto& combo = static_cast<HybridDesktopComboBox&>(*self);
        // The ComboBox takes its text for its value on Tab, before the text box loses the focus.
        if (key == winrt::Windows::System::VirtualKey::Tab) {
          combo.endEditing();
          return false;
        }
        if (key != winrt::Windows::System::VirtualKey::Enter) return false;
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
      self.pick(item);
    }
  }));
  // Closing the list takes the selection for the value, whatever the text box says by then.
  parts->opened = combo.DropDownOpened(winrt::auto_revoke, handler(*this, [](HybridDesktopComboBox& self, auto&&) {
    if (const auto& text = partsOf<ComboParts>(self).text; text->box()) self.apply([&] { self.select(text->text()); });
  }));
  parts->comboLoaded = combo.Loaded(winrt::auto_revoke, handler(*this, [](HybridDesktopComboBox& self, auto&&) {
    self.attachText();
    self.applyInteraction();
  }));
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
    _synced = false;
    showValue();
  }
}

void HybridDesktopComboBox::applyControlSize() {
  const auto metrics = metricsFor(_controlSize);
  applyMetrics(partsOf<ComboParts>(*this).combo, metrics);
}

int32_t HybridDesktopComboBox::indexOf(const std::string& text) const {
  const auto found = std::find(_items.begin(), _items.end(), text);
  return found == _items.end() ? -1 : static_cast<int32_t>(found - _items.begin());
}

void HybridDesktopComboBox::select(const std::string& text) {
  const auto combo = partsOf<ComboParts>(*this).combo;
  apply([&] {
    if (const auto index = indexOf(text); index >= 0) {
      if (combo.SelectedIndex() != index) combo.SelectedIndex(index);
    } else if (combo.IsEditable() && !text.empty()) {
      // Text that is no item has to be the selected item, or WinUI completes or drops it when the focus leaves.
      combo.SelectedItem(winrt::box_value(renderer::toHString(text)));
    } else if (combo.SelectedItem()) {
      combo.SelectedItem(nullptr);
    }
  });
}

void HybridDesktopComboBox::showValue() {
  // The ComboBox is not done with a choice from its list while it reports it.
  if (_reporting) return;
  auto& parts = partsOf<ComboParts>(*this);
  const bool editable = parts.combo.IsEditable();
  apply([&] {
    // A value that is no item shows as the placeholder of a ComboBox without a text box.
    const auto& hint = !editable && !_value.empty() && indexOf(_value) < 0 ? _value : _placeholder.value_or("");
    parts.combo.PlaceholderText(renderer::toHString(hint));
    if (!editable || !parts.text->box()) return select(_value);
    if (_synced && parts.text->text() == _value) return;
    // WinUI remembers only text that it writes itself. It takes any other for the start of an item, and completes it, when
    // the text box gets the focus.
    parts.combo.SelectedItem(nullptr);
    parts.text->write("");
    parts.text->expect(_value);
    select(_value);
    parts.text->write(_value);
    _synced = true;
  });
}

void HybridDesktopComboBox::change(const std::string& text) {
  if (_disabled || text == _value) return;
  // A rejected edit stays until editing ends (ControlledText).
  const bool typing = _typed && partsOf<ComboParts>(*this).text->isEditing();
  propose([&] { if (const auto listener = _onValueChange) listener->callSync(text); }, [&] { if (!typing) showValue(); });
}

void HybridDesktopComboBox::pick(const std::string& item) {
  _typed = false;
  _synced = false;
  if (_disabled || item == _value) return;
  proposeInEvent([&] { if (const auto listener = _onValueChange) listener->callSync(item); }, [](ControlView& self) {
    auto& combo = static_cast<HybridDesktopComboBox&>(self);
    if (!combo._typed) combo.showValue();
  });
}

void HybridDesktopComboBox::endEditing() {
  if (std::exchange(_typed, false)) submit();
  showValue();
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
  _synced = false;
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
