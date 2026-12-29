#pragma once
#include <NitroDesktop/ControlView.hpp>
#include <NitroDesktop/HybridNativeDesktopStepperStub.hpp>

namespace margelo::nitro::desktop {

/**
 Two joined WinUI RepeatButtons, up and down, that look like those of a NumberBox.
 */
class HybridDesktopStepper final : public InputControl<HybridNativeDesktopStepperStub> {
public:
  HybridDesktopStepper();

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
  double getStep() override {
    return _step;
  }
  void setStep(double step) override;
  bool getWraps() override {
    return _wraps;
  }
  void setWraps(bool wraps) override;
  bool getAutorepeat() override {
    return _autorepeat;
  }
  void setAutorepeat(bool autorepeat) override;
  void setOnValueChange(const std::optional<Callback<void(double)>>& listener) override {
    _onValueChange = listener;
  }

protected:
  void applyEnabled() override;
  void applyControlSize() override;

private:
  void applyRepeat();
  void step(double direction);
  double clamped(double value) const;

  double _value = 0;
  double _min = 0;
  double _max = 100;
  double _step = 1;
  bool _wraps = false;
  bool _autorepeat = true;
  std::optional<Callback<void(double)>> _onValueChange;
};

} // namespace margelo::nitro::desktop
