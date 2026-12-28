#pragma once
#include <NitroDesktop/ControlView.hpp>
#include <NitroDesktop/HybridNativeDesktopSliderStub.hpp>

namespace margelo::nitro::desktop {

/**
 A WinUI Slider. Without `continuous`, a drag is reported when it ends.
 */
class HybridDesktopSlider final : public TintedControl<HybridNativeDesktopSliderStub> {
public:
  HybridDesktopSlider();

  double getValue() override {
    return _value;
  }
  void setValue(double value) override;
  double getMin() override {
    return _min;
  }
  void setMin(double min) override;
  double getMax() override {
    return _max;
  }
  void setMax(double max) override;
  double getTickMarks() override {
    return _tickMarks;
  }
  void setTickMarks(double tickMarks) override;
  bool getAllowsTickMarkValuesOnly() override {
    return _allowsTickMarkValuesOnly;
  }
  void setAllowsTickMarkValuesOnly(bool allowsTickMarkValuesOnly) override;
  bool getContinuous() override {
    return _continuous;
  }
  void setContinuous(bool continuous) override;
  void setOnValueChange(const std::optional<Callback<void(double)>>& listener) override {
    _onValueChange = listener;
  }

protected:
  void applyTint() override;

private:
  void applyRange();
  void showValue();
  void valueChanged();
  void report();
  bool _dragging = false;
  /** The value changed, outside a drag as far as is known. */
  bool _unreported = false;

  double _value = 0;
  double _min = 0;
  double _max = 100;
  double _tickMarks = 0;
  bool _allowsTickMarkValuesOnly = false;
  bool _continuous = true;
  std::optional<Callback<void(double)>> _onValueChange;
};

} // namespace margelo::nitro::desktop
