#pragma once
#include <NitroDesktop/ControlView.hpp>
#include <NitroDesktop/HybridNativeDesktopSearchFieldStub.hpp>

namespace margelo::nitro::desktop {

/**
 A WinUI search box.
 */
class HybridDesktopSearchField final : public InputControl<HybridNativeDesktopSearchFieldStub> {
public:
  HybridDesktopSearchField();

  std::string getValue() override {
    return _value;
  }
  void setValue(const std::string& value) override;
  std::optional<std::string> getPlaceholder() override {
    return _placeholder;
  }
  void setPlaceholder(const std::optional<std::string>& placeholder) override;
  bool getSendsWholeSearchString() override {
    return _sendsWholeSearchString;
  }
  void setSendsWholeSearchString(bool sendsWholeSearchString) override;
  void setOnValueChange(const std::optional<Callback<void(const std::string&)>>& listener) override {
    _onValueChange = listener;
  }
  void setOnSubmit(const std::optional<Callback<void(const std::string&)>>& listener) override {
    _onSubmit = listener;
  }
  void setOnCancel(const std::optional<Callback<void()>>& listener) override {
    _onCancel = listener;
  }
  bool focus() override;

protected:
  void applyEnabled() override;
  void applyControlSize() override;
  void applyAccessibilityLabel() override;

private:
  void change(const std::string& text);
  void submit();
  void cancel();

  std::string _value;
  std::optional<std::string> _placeholder;
  bool _sendsWholeSearchString = false;
  std::optional<Callback<void(const std::string&)>> _onValueChange;
  std::optional<Callback<void(const std::string&)>> _onSubmit;
  std::optional<Callback<void()>> _onCancel;
};

} // namespace margelo::nitro::desktop
