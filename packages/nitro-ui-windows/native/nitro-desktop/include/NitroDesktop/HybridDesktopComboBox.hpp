#pragma once
#include <NitroDesktop/ControlView.hpp>
#include <NitroDesktop/HybridNativeDesktopComboBoxStub.hpp>

namespace margelo::nitro::desktop {

/**
 A text field with a list of suggestions (WinUI's editable ComboBox), or a plain ComboBox without `editable`.
 */
class HybridDesktopComboBox final : public InputControl<HybridNativeDesktopComboBoxStub> {
public:
  HybridDesktopComboBox();

  std::vector<std::string> getItems() override {
    return _items;
  }
  void setItems(const std::vector<std::string>& items) override;
  std::string getValue() override {
    return _value;
  }
  void setValue(const std::string& value) override;
  std::optional<std::string> getPlaceholder() override {
    return _placeholder;
  }
  void setPlaceholder(const std::optional<std::string>& placeholder) override;
  bool getCompletes() override {
    return _completes;
  }
  void setCompletes(bool completes) override;
  bool getEditable() override {
    return _editable;
  }
  void setEditable(bool editable) override;
  void setOnValueChange(const std::optional<Callback<void(const std::string&)>>& listener) override {
    _onValueChange = listener;
  }
  void setOnSubmit(const std::optional<Callback<void(const std::string&)>>& listener) override {
    _onSubmit = listener;
  }

protected:
  void applyEnabled() override;
  void applyControlSize() override;

private:
  void attachText();
  void showValue();
  void showPlaceholder();
  void fill();
  /** Makes WinUI forget the selection and the text it last searched for. The text box must be written after this. */
  void clearSelection();
  /** Makes the text in the text box, as it is, the ComboBox's own. `change` is made to its items meanwhile. */
  void adoptText(const std::function<void()>& change = nullptr);
  /** The index of the item that reads `text`, or -1. */
  int32_t indexOf(const std::string& text) const;
  /** Selects the item that reads `text`, or the text itself where it is no item. */
  void select(const std::string& text);
  /** The user typed `text`. */
  void change(const std::string& text);
  /** The user chose `item` from the list. */
  void pick(const std::string& item);
  void submit(const std::string& text);
  void endEditing();
  /** The focus is on the ComboBox itself or in its list. */
  bool holdsFocus();
  /** The list opened or closed. */
  void listToggled();
  /** Runs `run` once WinUI is done with the event it reports. */
  void later(std::function<void(HybridDesktopComboBox&)> run);
  /** Escape: closes the list and takes back what the user typed. False if there is neither. */
  bool revert();
  /** The user is typing: the text box keeps their text. */
  bool _typed = false;
  /** What the user typed or chose since they last submitted, which JS may not have made the value yet. */
  std::optional<std::string> _unsent;
  /** New items came while the ComboBox reported a choice. */
  bool _itemsChanged = false;
  /** The value last shown outside of typing. */
  std::string _committed;
  /** The ComboBox's own idea of its text is the value. */
  bool _synced = false;

  std::vector<std::string> _items;
  std::string _value;
  std::optional<std::string> _placeholder;
  bool _completes = true;
  bool _editable = true;
  std::optional<Callback<void(const std::string&)>> _onValueChange;
  std::optional<Callback<void(const std::string&)>> _onSubmit;
};

} // namespace margelo::nitro::desktop
