#include "Controls.hpp"
#include <NitroDesktop/HybridDesktopColorWell.hpp>
#include <NitroDesktop/HybridDesktopDatePicker.hpp>
#include <algorithm>
#include <cmath>

namespace margelo::nitro::desktop {

// ------------------------------------------------------------------------------------------- DatePicker
namespace {

using winrt::Windows::Foundation::DateTime;
using winrt::Windows::Foundation::TimeSpan;

constexpr double kTicksPerMs = 10000;
constexpr double kMsPerDay = 86400000;
/** 1601 to 1970, in ms. */
constexpr double kEpoch = 11644473600000;
/** The years WinUI's calendars can show with room to spare: 1602 to 9998. */
constexpr double kEarliest = kEpoch * -1 + 366 * kMsPerDay;
constexpr double kLatest = 253339228800000;

double shown(double ms) {
  return std::isfinite(ms) ? std::clamp(ms, kEarliest, kLatest) : 0;
}

DateTime toDateTime(double ms) {
  return DateTime(TimeSpan(static_cast<int64_t>((shown(ms) + kEpoch) * kTicksPerMs)));
}

double fromDateTime(DateTime date) {
  return static_cast<double>(date.time_since_epoch().count()) / kTicksPerMs - kEpoch;
}

SYSTEMTIME toLocal(double ms) {
  const uint64_t ticks = static_cast<uint64_t>((shown(ms) + kEpoch) * kTicksPerMs);
  const FILETIME file{static_cast<DWORD>(ticks), static_cast<DWORD>(ticks >> 32)};
  SYSTEMTIME utc{};
  SYSTEMTIME local{};
  winrt::check_bool(FileTimeToSystemTime(&file, &utc));
  winrt::check_bool(SystemTimeToTzSpecificLocalTimeEx(nullptr, &utc, &local));
  return local;
}

double fromLocal(const SYSTEMTIME& local) {
  SYSTEMTIME utc{};
  FILETIME file{};
  winrt::check_bool(TzSpecificLocalTimeToSystemTimeEx(nullptr, &local, &utc));
  winrt::check_bool(SystemTimeToFileTime(&utc, &file));
  return static_cast<double>((static_cast<uint64_t>(file.dwHighDateTime) << 32) | file.dwLowDateTime) / kTicksPerMs - kEpoch;
}

bool sameDay(double a, double b) {
  const auto first = toLocal(a);
  const auto second = toLocal(b);
  return first.wYear == second.wYear && first.wMonth == second.wMonth && first.wDay == second.wDay;
}

/** The day of `day` at the time of `time`. */
double joined(double day, double time) {
  auto local = toLocal(day);
  const auto clock = toLocal(time);
  local.wHour = clock.wHour;
  local.wMinute = clock.wMinute;
  local.wSecond = clock.wSecond;
  local.wMilliseconds = clock.wMilliseconds;
  return fromLocal(local);
}

struct DateParts : ControlParts {
  controls::CalendarDatePicker field{nullptr};
  controls::CalendarView calendar{nullptr};
  controls::TimePicker time{nullptr};
  controls::CalendarDatePicker::DateChanged_revoker fieldChanged;
  controls::CalendarView::SelectedDatesChanged_revoker calendarChanged;
  controls::TimePicker::TimeChanged_revoker timeChanged;
  mux::FrameworkElement::Loaded_revoker timeLoaded;
};

} // namespace

HybridDesktopDatePicker::HybridDesktopDatePicker() {
  auto parts = std::make_shared<DateParts>();
  parts->content = groupPanel();
  mount(parts);
  rebuild();
}

void HybridDesktopDatePicker::rebuild() {
  auto& parts = partsOf<DateParts>(*this);
  parts.fieldChanged.revoke();
  parts.calendarChanged.revoke();
  parts.timeChanged.revoke();
  parts.field = nullptr;
  parts.calendar = nullptr;
  parts.time = nullptr;
  controls::StackPanel panel;
  panel.Spacing(8);
  panel.VerticalAlignment(mux::VerticalAlignment::Center);
  const bool graphical = _pickerStyle == DatePickerStyle::GRAPHICAL;
  panel.Orientation(graphical ? controls::Orientation::Vertical : controls::Orientation::Horizontal);
  if (_mode != DatePickerMode::TIME && graphical) {
    parts.calendar = controls::CalendarView();
    // WinUI's 12 points leave too little for the names of most days, which then take two lines.
    parts.calendar.Resources().Insert(winrt::box_value(L"CalendarViewWeekDayPadding"), winrt::box_value(mux::Thickness{2, 12, 2, 12}));
    parts.calendarChanged = parts.calendar.SelectedDatesChanged(
        winrt::auto_revoke, userHandler(*this, [](HybridDesktopDatePicker& self, const controls::CalendarViewSelectedDatesChangedEventArgs& args) {
          // A click on the selected day takes the selection away.
          const double shown = self.limited(self._timestampMs);
          self.change(args.AddedDates().Size() > 0 ? joined(fromDateTime(args.AddedDates().GetAt(0)), shown) : shown);
        }));
    panel.Children().Append(parts.calendar);
  } else if (_mode != DatePickerMode::TIME) {
    parts.field = controls::CalendarDatePicker();
    parts.fieldChanged = parts.field.DateChanged(
        winrt::auto_revoke, userHandler(*this, [](HybridDesktopDatePicker& self, const controls::CalendarDatePickerDateChangedEventArgs& args) {
          const auto date = args.NewDate();
          const double shown = self.limited(self._timestampMs);
          self.change(date ? joined(fromDateTime(date.Value()), shown) : shown);
        }));
    panel.Children().Append(parts.field);
  }
  if (_mode != DatePickerMode::DATE) {
    parts.time = controls::TimePicker();
    parts.time.MinWidth(0);
    parts.timeChanged = parts.time.TimeChanged(winrt::auto_revoke, userHandler(*this, [](HybridDesktopDatePicker& self, const controls::TimePickerValueChangedEventArgs& args) {
      auto local = toLocal(self.limited(self._timestampMs));
      const auto minutes = std::chrono::duration_cast<std::chrono::minutes>(args.NewTime()).count();
      local.wHour = static_cast<WORD>(minutes / 60);
      local.wMinute = static_cast<WORD>(minutes % 60);
      self.change(fromLocal(local));
    }));
    parts.timeLoaded = parts.time.Loaded(winrt::auto_revoke, handler(*this, [](HybridDesktopDatePicker& self, auto&&) {
      self.applyControlSize();
      self.applyInteraction();
    }));
    panel.Children().Append(parts.time);
  }
  const auto children = parts.content.as<controls::Grid>().Children();
  children.Clear();
  children.Append(panel);
  applyControlSize();
  applyRange();
  applyTint();
  applyEnabled();
  showValue();
  applyInteraction();
  contentSizeChanged();
}

void HybridDesktopDatePicker::applyRange() {
  auto& parts = partsOf<DateParts>(*this);
  // WinUI's own limits are 100 years either way. A value outside them would be moved.
  const double value = shown(_timestampMs);
  const auto first = toDateTime(_minTimestampMs ? *_minTimestampMs : std::min(value, -2208988800000.0));
  const auto last = toDateTime(std::max(_minTimestampMs.value_or(kEarliest), _maxTimestampMs ? *_maxTimestampMs : std::max(value, 7258118400000.0)));
  apply([&] {
    const auto set = [&](const auto& control) {
      if (!control) return;
      // The least date may not pass the greatest one on the way.
      if (first > control.MaxDate()) {
        control.MaxDate(last);
        control.MinDate(first);
      } else {
        control.MinDate(first);
        control.MaxDate(last);
      }
    };
    set(parts.field);
    if (!parts.calendar || (parts.calendar.MinDate() == first && parts.calendar.MaxDate() == last)) return;
    set(parts.calendar);
    // It goes to its first month when its limits change.
    parts.calendar.SetDisplayDate(toDateTime(limited(_timestampMs)));
  });
}

double HybridDesktopDatePicker::limited(double timestampMs) const {
  const double early = _maxTimestampMs ? std::min(timestampMs, *_maxTimestampMs) : timestampMs;
  return _minTimestampMs ? std::max(early, *_minTimestampMs) : early;
}

void HybridDesktopDatePicker::showValue() {
  auto& parts = partsOf<DateParts>(*this);
  // WinUI's calendars throw for a day they do not allow.
  const double value = limited(_timestampMs);
  apply([&] {
    const auto date = toDateTime(value);
    if (parts.field) {
      const auto current = parts.field.Date();
      if (!current || !sameDay(fromDateTime(current.Value()), value)) parts.field.Date(date);
    }
    if (parts.calendar) {
      const auto dates = parts.calendar.SelectedDates();
      if (dates.Size() != 1 || !sameDay(fromDateTime(dates.GetAt(0)), value)) {
        dates.Clear();
        dates.Append(date);
        parts.calendar.SetDisplayDate(date);
      }
    }
    if (parts.time) {
      const auto local = toLocal(value);
      const TimeSpan time = std::chrono::hours(local.wHour) + std::chrono::minutes(local.wMinute);
      if (parts.time.Time() != time) parts.time.Time(time);
      if (!parts.time.SelectedTime()) parts.time.SelectedTime(time);
    }
  });
}

void HybridDesktopDatePicker::change(double timestampMs) {
  const double next = std::round(limited(timestampMs));
  // The calendar refuses a change of its dates while it reports one.
  proposeInEvent([&] { if (const auto listener = _onValueChange; listener && next != std::round(limited(_timestampMs))) listener->callSync(next); },
                 [](ControlView& self) { static_cast<HybridDesktopDatePicker&>(self).update(); });
}

void HybridDesktopDatePicker::applyEnabled() {
  auto& parts = partsOf<DateParts>(*this);
  if (parts.field) parts.field.IsEnabled(!_disabled);
  if (parts.calendar) parts.calendar.IsEnabled(!_disabled);
  if (parts.time) parts.time.IsEnabled(!_disabled);
}

void HybridDesktopDatePicker::applyControlSize() {
  auto& parts = partsOf<DateParts>(*this);
  const auto metrics = metricsFor(_controlSize);
  if (parts.field) applyMetrics(parts.field, metrics);
  if (parts.time) {
    applyMetrics(parts.time, metrics);
    // WinUI's own places the text a little high.
    const double above = std::max(0.0, (metrics.height - 2 - metrics.fontSize * 1.36) / 2);
    parts.time.Resources().Insert(winrt::box_value(L"TimePickerHostPadding"), winrt::box_value(mux::Thickness{0, above, 0, 0}));
    // Its button, once there is one, has a height of its own.
    if (const auto button = templatePart(parts.time, L"FlyoutButton").try_as<controls::Button>()) button.Height(metrics.height);
  }
  if (parts.calendar) parts.calendar.IsTextScaleFactorEnabled(false);
}

void HybridDesktopDatePicker::applyTint() {
  auto& parts = partsOf<DateParts>(*this);
  overrideBrushes(parts.content, {
      {{L"CalendarDatePickerTextForeground", L"CalendarDatePickerTextForegroundSelected", L"TimePickerButtonForeground", L"TimePickerButtonForegroundPointerOver"}, _tintColor},
  });
}

void HybridDesktopDatePicker::setTimestampMs(double timestampMs) {
  valueSet();
  _timestampMs = timestampMs;
  update();
}
void HybridDesktopDatePicker::update() {
  if (_reporting) return;
  applyRange();
  // New limits can have moved what the controls show.
  showValue();
}
void HybridDesktopDatePicker::setMinTimestampMs(const std::optional<double>& minTimestampMs) {
  _minTimestampMs = minTimestampMs;
  update();
}
void HybridDesktopDatePicker::setMaxTimestampMs(const std::optional<double>& maxTimestampMs) {
  _maxTimestampMs = maxTimestampMs;
  update();
}
void HybridDesktopDatePicker::setMode(DatePickerMode mode) {
  if (mode == _mode) return;
  _mode = mode;
  rebuild();
}
void HybridDesktopDatePicker::setPickerStyle(DatePickerStyle pickerStyle) {
  if (pickerStyle == _pickerStyle) return;
  _pickerStyle = pickerStyle;
  rebuild();
}

// ------------------------------------------------------------------------------------------- ColorWell
namespace {

struct ColorParts : ControlParts {
  controls::Border swatch;
  controls::Flyout flyout;
  /** Made when the flyout first opens. */
  controls::ColorPicker picker{nullptr};
  controls::ColorPicker::ColorChanged_revoker changed;
  primitives::FlyoutBase::Opening_revoker opening;
};

double fromColor(const winrt::Windows::UI::Color& color) {
  return static_cast<double>((static_cast<uint32_t>(color.R) << 24) | (static_cast<uint32_t>(color.G) << 16) | (static_cast<uint32_t>(color.B) << 8) | color.A);
}

} // namespace

HybridDesktopColorWell::HybridDesktopColorWell() {
  auto parts = std::make_shared<ColorParts>();
  parts->swatch.CornerRadius({3, 3, 3, 3});
  parts->swatch.BorderThickness({1, 1, 1, 1});
  parts->swatch.Style(themeStyle(L"Border", {{L"BorderBrush", L"ControlStrongStrokeColorDefaultBrush"}}));
  parts->opening = parts->flyout.Opening(winrt::auto_revoke, handler(*this, [](HybridDesktopColorWell& self, auto&&) {
    auto& parts = partsOf<ColorParts>(self);
    if (!parts.picker) {
      parts.picker = controls::ColorPicker();
      parts.picker.IsAlphaEnabled(self._supportsAlpha);
      parts.changed = parts.picker.ColorChanged(winrt::auto_revoke, userHandler(self, [](HybridDesktopColorWell& view, const controls::ColorChangedEventArgs& args) {
        view.picked(fromColor(args.NewColor()));
      }));
      parts.flyout.Content(parts.picker);
    }
    self.showColor();
  }));
  parts->content = controls::Button();
  mount(parts);
  rebuild();
}

void HybridDesktopColorWell::rebuild() {
  auto& parts = partsOf<ColorParts>(*this);
  const auto previous = parts.content.as<controls::Button>();
  previous.Flyout(nullptr);
  previous.Content(nullptr);
  // The expanded style shows that it opens something.
  const controls::Button button = _wellStyle == ColorWellStyle::EXPANDED ? controls::DropDownButton().as<controls::Button>() : controls::Button();
  button.Flyout(parts.flyout);
  button.Content(parts.swatch);
  button.VerticalAlignment(mux::VerticalAlignment::Center);
  parts.content = button;
  applyControlSize();
  showColor();
  contentReplaced();
}

void HybridDesktopColorWell::applyControlSize() {
  auto& parts = partsOf<ColorParts>(*this);
  const auto metrics = metricsFor(_controlSize);
  const auto button = parts.content.as<controls::Button>();
  applyMetrics(button, metrics);
  button.Padding({5, 0, 5, 0});
  parts.swatch.Width(metrics.height);
  parts.swatch.Height(metrics.height - 12);
}

void HybridDesktopColorWell::showColor() {
  auto& parts = partsOf<ColorParts>(*this);
  const auto color = renderer::toColor(_color);
  parts.swatch.Background(renderer::toBrush(_color));
  mux::Automation::AutomationProperties::SetItemStatus(parts.content, renderer::toHString([&] {
    char hex[10];
    snprintf(hex, sizeof(hex), "#%08X", static_cast<unsigned>(static_cast<uint64_t>(_color)));
    return std::string(hex);
  }()));
  // The picker does not take a color while it reports one.
  if (!_reporting && parts.picker && parts.picker.Color() != color) apply([&] { parts.picker.Color(color); });
}

void HybridDesktopColorWell::picked(double color) {
  if (_disabled || color == _color) return;
  proposeInEvent([&] { if (const auto listener = _onColorChange) listener->callSync(color); },
                 [](ControlView& self) { static_cast<HybridDesktopColorWell&>(self).showColor(); });
}

void HybridDesktopColorWell::setColor(double color) {
  valueSet();
  _color = color;
  showColor();
}
void HybridDesktopColorWell::setSupportsAlpha(bool supportsAlpha) {
  _supportsAlpha = supportsAlpha;
  if (const auto picker = partsOf<ColorParts>(*this).picker) picker.IsAlphaEnabled(supportsAlpha);
}
void HybridDesktopColorWell::setWellStyle(ColorWellStyle wellStyle) {
  if (wellStyle == _wellStyle) return;
  _wellStyle = wellStyle;
  rebuild();
}

} // namespace margelo::nitro::desktop
