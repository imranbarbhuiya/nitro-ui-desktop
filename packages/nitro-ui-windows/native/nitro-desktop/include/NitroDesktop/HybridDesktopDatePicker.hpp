#pragma once
#include <NitroDesktop/ControlView.hpp>
#include <NitroDesktop/HybridNativeDesktopDatePickerStub.hpp>

namespace margelo::nitro::desktop {

/**
 WinUI's CalendarDatePicker (or CalendarView, for the `graphical` style) and TimePicker, in local time.
 */
class HybridDesktopDatePicker final : public TintedControl<HybridNativeDesktopDatePickerStub> {
public:
  HybridDesktopDatePicker();

  double getTimestampMs() override {
    return _timestampMs;
  }
  void setTimestampMs(double timestampMs) override;
  std::optional<double> getMinTimestampMs() override {
    return _minTimestampMs;
  }
  void setMinTimestampMs(const std::optional<double>& minTimestampMs) override;
  std::optional<double> getMaxTimestampMs() override {
    return _maxTimestampMs;
  }
  void setMaxTimestampMs(const std::optional<double>& maxTimestampMs) override;
  DatePickerMode getMode() override {
    return _mode;
  }
  void setMode(DatePickerMode mode) override;
  DatePickerStyle getPickerStyle() override {
    return _pickerStyle;
  }
  void setPickerStyle(DatePickerStyle pickerStyle) override;
  void setOnValueChange(const std::optional<Callback<void(double)>>& listener) override {
    _onValueChange = listener;
  }

protected:
  void applyEnabled() override;
  void applyControlSize() override;
  void applyTint() override;

private:
  void rebuild();
  void applyRange();
  /** Shows the value and the limits. */
  void update();
  void showValue();
  /** `timestampMs` moved between the limits. */
  double limited(double timestampMs) const;
  void change(double timestampMs);

  double _timestampMs = 0;
  std::optional<double> _minTimestampMs;
  std::optional<double> _maxTimestampMs;
  DatePickerMode _mode = DatePickerMode::DATE;
  DatePickerStyle _pickerStyle = DatePickerStyle::FIELD;
  std::optional<Callback<void(double)>> _onValueChange;
};

} // namespace margelo::nitro::desktop
