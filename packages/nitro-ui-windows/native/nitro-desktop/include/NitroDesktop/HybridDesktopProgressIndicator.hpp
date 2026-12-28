#pragma once
#include <NitroDesktop/ControlView.hpp>
#include <NitroDesktop/HybridNativeDesktopProgressIndicatorStub.hpp>

namespace margelo::nitro::desktop {

/**
 A WinUI ProgressBar, or a ProgressRing for the `spinner` variant.
 */
class HybridDesktopProgressIndicator final : public DesktopControl<HybridNativeDesktopProgressIndicatorStub> {
public:
  HybridDesktopProgressIndicator();

  ProgressVariant getVariant() override {
    return _variant;
  }
  void setVariant(ProgressVariant variant) override;
  bool getIndeterminate() override {
    return _indeterminate;
  }
  void setIndeterminate(bool indeterminate) override;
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

protected:
  void applyControlSize() override;

private:
  void rebuild();
  void applyValue();

  ProgressVariant _variant = ProgressVariant::BAR;
  bool _indeterminate = false;
  double _value = 0;
  double _min = 0;
  double _max = 100;
};

} // namespace margelo::nitro::desktop
