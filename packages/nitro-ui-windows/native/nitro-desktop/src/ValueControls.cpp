#include "Controls.hpp"
#include <NitroDesktop/HybridDesktopProgressIndicator.hpp>
#include <NitroDesktop/HybridDesktopSlider.hpp>
#include <NitroDesktop/HybridDesktopStepper.hpp>
#include <NitroModules/WindowsUIThread.hpp>
#include <algorithm>
#include <cmath>
#include <limits>
#include <winrt/Windows.System.h>

namespace margelo::nitro::desktop {
namespace {

/** `value` between `min` and `max`, where a `max` below `min` counts as `min`. */
double within(double value, double min, double max) {
  return std::isnan(value) ? min : std::clamp(value, min, std::max(min, max));
}

} // namespace

// ------------------------------------------------------------------------------------------- Slider
namespace {
/** The value at the start of a slider's track, where the slider itself starts from 0. Shared with its automation peer. */
using Origin = std::shared_ptr<double>;

struct SliderPeer : peers::SliderAutomationPeerT<SliderPeer> {
  using Base = peers::SliderAutomationPeerT<SliderPeer>;
  SliderPeer(const controls::Slider& slider, Origin origin) : Base(slider), owner(winrt::make_weak(slider)), origin(std::move(origin)) {}
  winrt::Windows::Foundation::IInspectable GetPatternCore(peers::PatternInterface const& pattern) {
    if (pattern != peers::PatternInterface::RangeValue || *origin == 0) return Base::GetPatternCore(pattern);
    const auto read = [owner = owner](auto body) {
      return [owner, body](auto... args) {
        const auto slider = owner.get();
        if (!slider) throw winrt::hresult_error(kElementNotAvailable);
        return body(slider, args...);
      };
    };
    return rangeProvider({
        .value = read([origin = origin](const controls::Slider& slider) { return *origin + slider.Value(); }),
        .min = read([origin = origin](const controls::Slider& slider) { return *origin + slider.Minimum(); }),
        .max = read([origin = origin](const controls::Slider& slider) { return *origin + slider.Maximum(); }),
        .smallChange = read([](const controls::Slider& slider) { return slider.SmallChange(); }),
        .largeChange = read([](const controls::Slider& slider) { return slider.LargeChange(); }),
        .isEnabled = read([](const controls::Slider& slider) { return slider.IsEnabled(); }),
        .set = read([origin = origin](const controls::Slider& slider, double value) { slider.Value(value - *origin); }),
    });
  }
  const winrt::weak_ref<controls::Slider> owner;
  const Origin origin;
};

struct OffsetSlider : controls::SliderT<OffsetSlider> {
  explicit OffsetSlider(Origin origin) : origin(std::move(origin)) {}
  peers::AutomationPeer OnCreateAutomationPeer() {
    return winrt::make<SliderPeer>(*this, origin);
  }
  const Origin origin;
};

struct SliderParts : ControlParts {
  Origin origin = std::make_shared<double>(0);
  controls::Slider slider = winrt::make<OffsetSlider>(origin);
  primitives::RangeBase::ValueChanged_revoker changed;
};
} // namespace

HybridDesktopSlider::HybridDesktopSlider() {
  auto parts = std::make_shared<SliderParts>();
  const auto slider = parts->slider;
  slider.IsThumbToolTipEnabled(false);
  slider.VerticalAlignment(mux::VerticalAlignment::Center);
  parts->changed = slider.ValueChanged(winrt::auto_revoke, handler(*this, [](HybridDesktopSlider& self, const primitives::RangeBaseValueChangedEventArgs& args) {
    const auto& parts = partsOf<SliderParts>(self);
    // WinUI tells screen readers the slider's own value.
    if (const auto peer = *parts.origin != 0 ? peers::FrameworkElementAutomationPeer::FromElement(parts.slider) : nullptr) {
      peer.RaisePropertyChangedEvent(mux::Automation::RangeValuePatternIdentifiers::ValueProperty(), winrt::box_value(args.OldValue() + *parts.origin),
                                     winrt::box_value(args.NewValue() + *parts.origin));
    }
    if (!self.isApplying()) self.valueChanged();
  }));
  // The slider marks its pointer events handled.
  slider.AddHandler(mux::UIElement::PointerPressedEvent(),
                    winrt::box_value(mux::Input::PointerEventHandler(handler(*this, [](HybridDesktopSlider& self, const mux::Input::PointerRoutedEventArgs& args) {
                      // The slider holds the pointer for the left button only.
                      if (args.GetCurrentPoint(nullptr).Properties().IsLeftButtonPressed()) self._dragging = true;
                    }))),
                    true);
  slider.AddHandler(mux::UIElement::PointerCaptureLostEvent(), winrt::box_value(mux::Input::PointerEventHandler(handler(*this, [](HybridDesktopSlider& self, auto&&) {
                      self._dragging = false;
                      self.report();
                    }))),
                    true);
  parts->content = slider;
  _minWidth = 140;
  mount(parts);
  applyRange();
}

void HybridDesktopSlider::applyRange() {
  apply([&] {
    const auto slider = partsOf<SliderParts>(*this).slider;
    const double range = std::max(0.0, _max - _min);
    const double marks = std::isfinite(_tickMarks) ? std::floor(_tickMarks) : 0;
    const double spacing = marks > 1 ? range / (marks - 1) : range;
    const bool snaps = _allowsTickMarkValuesOnly && marks > 1;
    // WinUI snaps to multiples of the spacing, wherever the ticks begin.
    const double passed = spacing > 0 ? _min / spacing : 0;
    const double origin = snaps && std::abs(passed - std::round(passed)) > 1e-9 ? _min : 0;
    *partsOf<SliderParts>(*this).origin = origin;
    slider.Minimum(_min - origin);
    slider.Maximum(std::max(_min, _max) - origin);
    // A WinUI slider moves in steps, whole numbers unless told otherwise.
    slider.StepFrequency(range > 0 ? range / 1000 : 1);
    slider.SmallChange(range / 100);
    slider.LargeChange(range / 10);
    slider.TickFrequency(spacing);
    slider.TickPlacement(marks > 0 ? primitives::TickPlacement::Outside : primitives::TickPlacement::None);
    slider.SnapsTo(snaps ? primitives::SliderSnapsTo::Ticks : primitives::SliderSnapsTo::StepValues);
    if (!_reporting) slider.Value(within(_value, _min, _max) - origin);
  });
}

void HybridDesktopSlider::showValue() {
  if (_reporting) return;
  auto& parts = partsOf<SliderParts>(*this);
  apply([&] { parts.slider.Value(within(_value, _min, _max) - *parts.origin); });
}

void HybridDesktopSlider::valueChanged() {
  if (_continuous) return report();
  if (_dragging) return;
  // A press moves the thumb before it is known to start a drag, which reports its end.
  _unreported = true;
  windows::enqueueOnUIThread([owner = handlerOwner()] {
    try {
      if (const auto view = owner->lock()) {
        auto& self = static_cast<HybridDesktopSlider&>(*view);
        if (self._unreported && !self._dragging) self.report();
      }
    } catch (...) {
      reportError();
    }
  });
}

void HybridDesktopSlider::report() {
  _unreported = false;
  const auto& parts = partsOf<SliderParts>(*this);
  const double next = parts.slider.Value() + *parts.origin;
  if (next == within(_value, _min, _max)) return;
  proposeInEvent([&] { if (const auto listener = _onValueChange) listener->callSync(next); },
                 [](ControlView& self) { static_cast<HybridDesktopSlider&>(self).showValue(); });
}

void HybridDesktopSlider::applyTint() {
  overrideBrushes(partsOf<SliderParts>(*this).slider, {
      {{L"SliderTrackValueFill", L"SliderThumbBackground"}, _tintColor},
      {{L"SliderTrackValueFillPointerOver", L"SliderThumbBackgroundPointerOver"}, faded(_tintColor, 0.9)},
      {{L"SliderTrackValueFillPressed", L"SliderThumbBackgroundPressed"}, faded(_tintColor, 0.8)},
  });
}

void HybridDesktopSlider::setValue(double value) {
  valueSet();
  _value = value;
  showValue();
}
void HybridDesktopSlider::setMin(double min) {
  _min = min;
  applyRange();
}
void HybridDesktopSlider::setMax(double max) {
  _max = max;
  applyRange();
}
void HybridDesktopSlider::setTickMarks(double tickMarks) {
  _tickMarks = tickMarks;
  applyRange();
  contentSizeChanged();
}
void HybridDesktopSlider::setAllowsTickMarkValuesOnly(bool allowsTickMarkValuesOnly) {
  _allowsTickMarkValuesOnly = allowsTickMarkValuesOnly;
  applyRange();
}
void HybridDesktopSlider::setContinuous(bool continuous) {
  _continuous = continuous;
}

// ------------------------------------------------------------------------------------------- Stepper
namespace {
struct StepperParts : ControlParts {
  primitives::RepeatButton up;
  primitives::RepeatButton down;
  primitives::ButtonBase::Click_revoker upClick;
  primitives::ButtonBase::Click_revoker downClick;
  mux::UIElement::KeyDown_revoker keyDown;
};
} // namespace

HybridDesktopStepper::HybridDesktopStepper() {
  auto parts = std::make_shared<StepperParts>();
  const auto read = [owner = handlerOwner()](auto body) {
    return [owner, body](auto... args) {
      const auto self = owner->lock();
      if (!self) throw winrt::hresult_error(kElementNotAvailable);
      return body(static_cast<HybridDesktopStepper&>(*self), args...);
    };
  };
  const auto group = groupPanel(RangeSource{
      .value = read([](HybridDesktopStepper& self) { return self.clamped(self._value); }),
      .min = read([](HybridDesktopStepper& self) { return self._min; }),
      .max = read([](HybridDesktopStepper& self) { return std::max(self._min, self._max); }),
      .smallChange = read([](HybridDesktopStepper& self) { return self._step; }),
      .largeChange = read([](HybridDesktopStepper& self) { return self._step; }),
      .isEnabled = read([](HybridDesktopStepper& self) { return !self._disabled; }),
      .set = read([](HybridDesktopStepper& self, double value) {
        if (value == self.clamped(self._value)) return;
        if (const auto listener = self._onValueChange) listener->callSync(value);
      }),
  });
  controls::StackPanel row;
  row.Orientation(controls::Orientation::Horizontal);
  row.Children().Append(parts->up);
  row.Children().Append(parts->down);
  group.Children().Append(row);
  group.TabFocusNavigation(mux::Input::KeyboardNavigationMode::Once);
  parts->up.CornerRadius({4, 0, 0, 4});
  parts->down.CornerRadius({0, 4, 4, 0});
  parts->down.BorderThickness({0, 1, 1, 1});
  mux::Automation::AutomationProperties::SetName(parts->up, L"Increase");
  mux::Automation::AutomationProperties::SetName(parts->down, L"Decrease");
  parts->upClick = parts->up.Click(winrt::auto_revoke, handler(*this, [](HybridDesktopStepper& self, auto&&) { self.step(1); }));
  parts->downClick = parts->down.Click(winrt::auto_revoke, handler(*this, [](HybridDesktopStepper& self, auto&&) { self.step(-1); }));
  parts->keyDown = group.KeyDown(winrt::auto_revoke, handler(*this, [](HybridDesktopStepper& self, const mux::Input::KeyRoutedEventArgs& args) {
    using winrt::Windows::System::VirtualKey;
    if (args.Key() != VirtualKey::Up && args.Key() != VirtualKey::Down) return;
    args.Handled(true);
    if (!self._autorepeat && args.KeyStatus().WasKeyDown) return;
    self.step(args.Key() == VirtualKey::Up ? 1 : -1);
  }));
  parts->content = group;
  mount(parts);
  applyControlSize();
  applyRepeat();
  applyEnabled();
}

void HybridDesktopStepper::applyControlSize() {
  auto& parts = partsOf<StepperParts>(*this);
  const auto metrics = metricsFor(_controlSize);
  for (const auto& [button, glyph] : {std::pair{parts.up, L"\uE70E"}, std::pair{parts.down, L"\uE70D"}}) {
    applyMetrics(button, metrics);
    button.Width(metrics.height);
    button.Padding({0, 0, 0, 0});
    controls::FontIcon icon;
    icon.IsTextScaleFactorEnabled(false);
    icon.Glyph(glyph);
    icon.FontSize(metrics.fontSize - 2);
    button.Content(icon);
  }
}

void HybridDesktopStepper::applyRepeat() {
  auto& parts = partsOf<StepperParts>(*this);
  for (const auto& button : {parts.up, parts.down}) button.Delay(_autorepeat ? 500 : std::numeric_limits<int32_t>::max());
}

double HybridDesktopStepper::clamped(double value) const {
  return within(value, _min, _max);
}

void HybridDesktopStepper::applyEnabled() {
  auto& parts = partsOf<StepperParts>(*this);
  const double value = clamped(_value);
  parts.up.IsEnabled(!_disabled && (_wraps || value < _max));
  parts.down.IsEnabled(!_disabled && (_wraps || value > _min));
}

void HybridDesktopStepper::step(double direction) {
  if (_disabled) return;
  const double current = clamped(_value);
  double next = current + direction * _step;
  if (_wraps && next > _max) next = _min;
  else if (_wraps && next < _min) next = _max;
  next = clamped(next);
  if (next == current) return;
  if (const auto listener = _onValueChange) listener->callSync(next);
}

void HybridDesktopStepper::setValue(double value) {
  const double before = clamped(_value);
  _value = value;
  applyEnabled();
  // A screen reader says the new value.
  const auto peer = peers::FrameworkElementAutomationPeer::FromElement(partsOf<StepperParts>(*this).content);
  if (peer && clamped(value) != before) {
    peer.RaisePropertyChangedEvent(mux::Automation::RangeValuePatternIdentifiers::ValueProperty(), winrt::box_value(before), winrt::box_value(clamped(value)));
  }
}
void HybridDesktopStepper::setMin(double min) {
  _min = min;
  applyEnabled();
}
void HybridDesktopStepper::setMax(double max) {
  _max = max;
  applyEnabled();
}
void HybridDesktopStepper::setStep(double step) {
  _step = step;
}
void HybridDesktopStepper::setWraps(bool wraps) {
  _wraps = wraps;
  applyEnabled();
}
void HybridDesktopStepper::setAutorepeat(bool autorepeat) {
  _autorepeat = autorepeat;
  applyRepeat();
}

// ------------------------------------------------------------------------------------------- ProgressIndicator
HybridDesktopProgressIndicator::HybridDesktopProgressIndicator() {
  auto parts = std::make_shared<ControlParts>();
  parts->content = controls::ProgressBar();
  mount(parts);
  rebuild();
}

void HybridDesktopProgressIndicator::rebuild() {
  auto& parts = partsOf<ControlParts>(*this);
  if (_variant == ProgressVariant::SPINNER) {
    parts.content = controls::ProgressRing();
    _minWidth = _minHeight = 0;
  } else {
    parts.content = controls::ProgressBar();
    parts.content.VerticalAlignment(mux::VerticalAlignment::Center);
    _minWidth = 160;
    _minHeight = 4;
  }
  applyControlSize();
  applyValue();
  contentReplaced();
}

void HybridDesktopProgressIndicator::applyControlSize() {
  const auto ring = partsOf<ControlParts>(*this).content.try_as<controls::ProgressRing>();
  if (!ring) return;
  const double side = _controlSize == ControlSize::MINI ? 12 : _controlSize == ControlSize::SMALL ? 16 : _controlSize == ControlSize::LARGE ? 48 : 32;
  // The style sets a least size of 16.
  ring.MinWidth(side);
  ring.MinHeight(side);
  ring.Width(side);
  ring.Height(side);
}

void HybridDesktopProgressIndicator::applyValue() {
  const double min = _min;
  const double max = std::max(_min, _max);
  const double value = within(_value, _min, _max);
  if (const auto ring = partsOf<ControlParts>(*this).content.try_as<controls::ProgressRing>()) {
    ring.IsIndeterminate(_indeterminate);
    ring.Minimum(min);
    ring.Maximum(max);
    ring.Value(value);
  } else if (const auto bar = partsOf<ControlParts>(*this).content.try_as<controls::ProgressBar>()) {
    bar.IsIndeterminate(_indeterminate);
    bar.Minimum(min);
    bar.Maximum(max);
    bar.Value(value);
  }
}

void HybridDesktopProgressIndicator::setVariant(ProgressVariant variant) {
  if (variant == _variant) return;
  _variant = variant;
  rebuild();
}
void HybridDesktopProgressIndicator::setIndeterminate(bool indeterminate) {
  _indeterminate = indeterminate;
  applyValue();
}
void HybridDesktopProgressIndicator::setValue(double value) {
  _value = value;
  applyValue();
}
void HybridDesktopProgressIndicator::setMin(double min) {
  _min = min;
  applyValue();
}
void HybridDesktopProgressIndicator::setMax(double max) {
  _max = max;
  applyValue();
}

} // namespace margelo::nitro::desktop
