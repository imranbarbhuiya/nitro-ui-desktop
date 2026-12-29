#include "ControlledText.hpp"
#include <NitroDesktop/HybridDesktopComboBox.hpp>
#include <NitroModules/WindowsUIThread.hpp>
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
  mux::UIElement::LostFocus_revoker lost;
  /** What the ComboBox's list has. */
  std::vector<std::string> listed;
  /** The list is open, or WinUI is just closing it. */
  bool open = false;
  /** Enter closes the list, which chooses the highlighted item. */
  bool choosing = false;
  /** An Escape that is not for the ComboBox is on its way up from the text box. */
  bool escaping = false;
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
        self._unsent = text;
        self._synced = false;
        self.change(text);
        // Without completion WinUI does not follow the typing, and would complete the text once the list closes.
        const auto& field = partsOf<ComboParts>(self).text;
        if (!self._completes && field->box()) self.select(field->text());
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
        if (key == winrt::Windows::System::VirtualKey::Escape) {
          // The ComboBox would go back to a selection of its own, which JS may have taken away since.
          partsOf<ComboParts>(combo).escaping = !combo.revert();
          return true;
        }
        if (key != winrt::Windows::System::VirtualKey::Enter) return false;
        // Enter in the open list picks the highlighted item, if there is one.
        if (partsOf<ComboParts>(combo).combo.IsDropDownOpen()) {
          partsOf<ComboParts>(combo).choosing = true;
          combo.later([](HybridDesktopComboBox& self) {
            partsOf<ComboParts>(self).choosing = false;
            if (self._typed || self._unsent) self.endEditing();
          });
          return false;
        }
        if (!combo._unsent) combo._unsent = partsOf<ComboParts>(combo).text->text();
        combo.endEditing();
        return true;
      },
      with([](HybridDesktopComboBox& self) { self.adoptText(); }),
      [owner = handlerOwner()] {
        const auto self = owner->lock();
        return self && static_cast<HybridDesktopComboBox&>(*self).holdsFocus();
      },
  });
  const auto combo = parts->combo;
  combo.HorizontalAlignment(mux::HorizontalAlignment::Stretch);
  combo.VerticalAlignment(mux::VerticalAlignment::Center);
  parts->changed = combo.SelectionChanged(winrt::auto_revoke, userHandler(*this, [](HybridDesktopComboBox& self, auto&&) {
    const auto& parts = partsOf<ComboParts>(self);
    // A click on an item selects it while the list is open. What WinUI selects as it closes the list is no choice, unless Enter closed it.
    if (parts.text->box() && parts.open && !parts.combo.IsDropDownOpen() && !parts.choosing) return;
    if (const auto index = indexFrom(parts.combo.SelectedIndex(), self._items.size())) {
      const auto item = self._items[*index];
      parts.text->expect(item);
      self.pick(item);
    }
  }));
  combo.RegisterPropertyChangedCallback(controls::ComboBox::IsDropDownOpenProperty(), [owner = handlerOwner()](auto&&, auto&&) {
    try {
      if (const auto self = owner->lock()) static_cast<HybridDesktopComboBox&>(*self).listToggled();
    } catch (...) {
      reportError();
    }
  });
  // Closing the list takes the selection for the value, whatever the text box says by then.
  parts->opened = combo.DropDownOpened(winrt::auto_revoke, handler(*this, [](HybridDesktopComboBox& self, auto&&) { self.adoptText(); }));
  parts->lost = combo.LostFocus(winrt::auto_revoke, handler(*this, [](HybridDesktopComboBox& self, auto&&) {
    // The text box had already given the focus to the list, or to the ComboBox.
    if ((self._typed || self._unsent) && !partsOf<ComboParts>(self).text->isEditing() && !self.holdsFocus()) self.endEditing();
  }));
  parts->comboLoaded = combo.Loaded(winrt::auto_revoke, handler(*this, [](HybridDesktopComboBox& self, auto&&) {
    self.attachText();
    self.applyInteraction();
  }));
  // Kept from the ComboBox only: above it, such an Escape is a key like any other, which closes a sheet.
  const mux::Input::KeyEventHandler passEscape = handler(*this, [](HybridDesktopComboBox& self, const mux::Input::KeyRoutedEventArgs& args) {
    if (std::exchange(partsOf<ComboParts>(self).escaping, false)) args.Handled(false);
  });
  native().surface.AddHandler(mux::UIElement::KeyDownEvent(), winrt::box_value(passEscape), true);
  parts->content = combo;
  _minWidth = 160;
  mount(parts);
  combo.IsEditable(_editable);
  applyControlSize();
}

bool HybridDesktopComboBox::holdsFocus() {
  const auto combo = partsOf<ComboParts>(*this).combo;
  const auto focused = combo.XamlRoot() ? mux::Input::FocusManager::GetFocusedElement(combo.XamlRoot()) : nullptr;
  if (!focused) return false;
  const auto item = focused.try_as<controls::ComboBoxItem>();
  return focused == combo || (item && controls::ItemsControl::ItemsControlFromItemContainer(item) == combo);
}

void HybridDesktopComboBox::later(std::function<void(HybridDesktopComboBox&)> run) {
  windows::enqueueOnUIThread([owner = handlerOwner(), run = std::move(run)] {
    if (const auto self = owner->lock()) run(static_cast<HybridDesktopComboBox&>(*self));
  });
}

void HybridDesktopComboBox::listToggled() {
  auto& parts = partsOf<ComboParts>(*this);
  parts.open = parts.combo.IsDropDownOpen();
  if (parts.open || isApplying() || !parts.text->box() || parts.text->isComposing()) return;
  // A click outside the list makes WinUI go back to an earlier selection and its text. The user's text stays.
  parts.text->write(std::string(parts.text->known()));
  later([](HybridDesktopComboBox& self) { self.adoptText(); });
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

void HybridDesktopComboBox::clearSelection() {
  const auto combo = partsOf<ComboParts>(*this).combo;
  // Only another selection makes WinUI forget the item it last found for the text. This one writes itself into the text box.
  combo.SelectedItem(winrt::box_value(L"\u200b"));
  combo.SelectedItem(nullptr);
}

void HybridDesktopComboBox::adoptText(const std::function<void()>& change) {
  auto& parts = partsOf<ComboParts>(*this);
  const auto box = parts.text->box();
  if (!box || parts.text->isComposing()) {
    if (change) apply(change);
    return;
  }
  const auto text = parts.text->text();
  // A change that TextChanged did not bring yet is still to be reported.
  const auto known = parts.text->known();
  const auto start = box.SelectionStart();
  const auto length = box.SelectionLength();
  apply([&] {
    clearSelection();
    if (change) change();
    select(text);
    parts.text->write(text);
    parts.text->expect(known);
    box.Select(start, length);
  });
}

void HybridDesktopComboBox::showValue() {
  // The ComboBox is not done with a choice from its list while it reports it.
  if (_reporting) return;
  _committed = _value;
  auto& parts = partsOf<ComboParts>(*this);
  const bool editable = parts.combo.IsEditable();
  apply([&] {
    showPlaceholder();
    if (!editable || !parts.text->box()) return select(_value);
    if (_synced && parts.text->text() == _value) return;
    // WinUI remembers only text that it writes itself. It takes any other for the start of an item, and completes it, when
    // the text box gets the focus.
    clearSelection();
    parts.text->expect(_value);
    select(_value);
    parts.text->write(_value);
    _synced = true;
  });
}

void HybridDesktopComboBox::showPlaceholder() {
  const auto combo = partsOf<ComboParts>(*this).combo;
  // A value that is no item shows as the placeholder of a ComboBox without a text box.
  const bool hidden = !combo.IsEditable() && !_value.empty() && indexOf(_value) < 0;
  combo.PlaceholderText(renderer::toHString(hidden ? _value : _placeholder.value_or("")));
}

void HybridDesktopComboBox::change(const std::string& text) {
  const auto field = partsOf<ComboParts>(*this).text;
  if (_disabled || text == field->latest()) return;
  // A rejected edit stays until editing ends (ControlledText).
  const bool typing = _typed && field->isEditing();
  propose([&] {
    if (const auto listener = _onValueChange) field->ask(text, [&] { listener->callSync(text); });
  }, [&] { if (!typing) showValue(); });
}

void HybridDesktopComboBox::pick(const std::string& item) {
  _typed = false;
  _synced = false;
  if (_disabled) return;
  const auto field = partsOf<ComboParts>(*this).text;
  field->settle();
  // The arrow keys write the item into the text box before Enter chooses it.
  const bool reported = item == field->latest() || _unsent == item;
  _unsent = item;
  proposeInEvent([&] {
    // JS may remove or disable the control for this value, which is submitted all the same.
    const auto onSubmit = _onSubmit;
    if (const auto listener = _onValueChange; listener && !reported) field->ask(item, [&] { listener->callSync(item); });
    const auto text = std::exchange(_unsent, std::nullopt);
    if (onSubmit) onSubmit->callSync(text.value_or(item));
  }, [](ControlView& self) {
    auto& combo = static_cast<HybridDesktopComboBox&>(self);
    if (std::exchange(combo._itemsChanged, false)) combo.fill();
    if (!combo._typed) combo.endEditing();
  });
}

void HybridDesktopComboBox::endEditing() {
  _typed = false;
  const auto text = std::exchange(_unsent, std::nullopt);
  if (const auto listener = _onSubmit; listener && text && !_disabled) {
    partsOf<ComboParts>(*this).text->afterAnswer(*text, [listener](const std::string& text) { listener->callSync(text); });
  }
  showValue();
}

bool HybridDesktopComboBox::revert() {
  auto& parts = partsOf<ComboParts>(*this);
  if (!_typed && !parts.combo.IsDropDownOpen()) return false;
  const auto text = _committed;
  if (std::exchange(_typed, false)) _unsent.reset();
  _synced = false;
  apply([&] { parts.combo.IsDropDownOpen(false); });
  parts.text->write(text);
  adoptText();
  change(text);
  return true;
}

void HybridDesktopComboBox::setItems(const std::vector<std::string>& items) {
  if (items == _items) return;
  _items = items;
  // The ComboBox is not done with a choice from its list while it reports it.
  if (_reporting) _itemsChanged = true;
  else fill();
}

void HybridDesktopComboBox::fill() {
  auto& parts = partsOf<ComboParts>(*this);
  adoptText([&] {
    // Only what changed: the text box loses the focus when the list is cleared.
    const auto list = parts.combo.Items();
    const auto old = std::exchange(parts.listed, _items);
    auto next = old.begin();
    uint32_t index = 0;
    for (const auto& item : _items) {
      const auto kept = std::find(next, old.end(), item);
      if (kept == old.end()) {
        list.InsertAt(index, winrt::box_value(renderer::toHString(item)));
      } else {
        for (; next != kept; ++next) list.RemoveAt(index);
        ++next;
      }
      ++index;
    }
    for (; next != old.end(); ++next) list.RemoveAt(index);
  });
  _synced = false;
  // While the user types, the text box keeps their text.
  if (!parts.text->isEditing()) showValue();
  contentSizeChanged();
}

void HybridDesktopComboBox::setValue(const std::string& value) {
  valueSet();
  if (value != _value) {
    _synced = false;
    // What the text box shows is what the user submits.
    if (_unsent) _unsent = value;
  }
  _value = value;
  auto& parts = partsOf<ComboParts>(*this);
  parts.text->setValue(value);
  // Selecting the item would select all of the text being typed.
  if (!parts.text->isUnreported() && (!_typed || !parts.text->isEditing())) showValue();
}

void HybridDesktopComboBox::setPlaceholder(const std::optional<std::string>& placeholder) {
  _placeholder = placeholder;
  showPlaceholder();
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
  const auto& parts = partsOf<ComboParts>(*this);
  parts.combo.IsEnabled(!_disabled);
  // WinUI shows nothing in a disabled text field whose text is no item.
  const bool editable = _editable && !_disabled;
  if (!editable) {
    // The ComboBox empties the text box, which is no change of the user's.
    parts.text->detach();
    _typed = false;
    _unsent.reset();
  }
  parts.combo.IsEditable(editable);
  attachText();
  showValue();
}

} // namespace margelo::nitro::desktop
