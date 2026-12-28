#include "WinUI.hpp"
#include "DateLabel.hpp"
#include <algorithm>
#include <cmath>
#include <icu.h>
#include <winrt/Windows.Globalization.DateTimeFormatting.h>

namespace margelo::nitro::swiftui {
namespace {

constexpr double kMinute = 60'000;

std::wstring absolute(double date, const wchar_t* pattern) {
  using winrt::Windows::Foundation::DateTime;
  const auto time = winrt::clock::from_time_t(0) + std::chrono::milliseconds(static_cast<int64_t>(std::llround(date)));
  const winrt::Windows::Globalization::DateTimeFormatting::DateTimeFormatter formatter(pattern);
  return std::wstring(formatter.Format(std::chrono::time_point_cast<DateTime::duration>(time)));
}

constexpr const wchar_t* kNarrow = L" unit-width-narrow"; // 2h
constexpr const wchar_t* kShort = L" unit-width-short"; // 2 hr
constexpr const wchar_t* kFull = L" unit-width-full-name"; // 2 hours

std::wstring amount(int64_t value, const wchar_t* unit, const wchar_t* width) {
  const std::wstring skeleton = std::wstring(L"measure-unit/duration-") + unit + width;
  UErrorCode error = U_ZERO_ERROR;
  UNumberFormatter* formatter = unumf_openForSkeletonAndLocale(reinterpret_cast<const UChar*>(skeleton.c_str()), -1, nullptr, &error);
  UFormattedNumber* result = unumf_openResult(&error);
  unumf_formatInt(formatter, value, result, &error);
  UChar text[128];
  const int32_t length = unumf_resultToString(result, text, static_cast<int32_t>(std::size(text)), &error);
  unumf_closeResult(result);
  unumf_close(formatter);
  if (U_FAILURE(error)) return std::to_wstring(value) + L" " + unit;
  return std::wstring(reinterpret_cast<const wchar_t*>(text), static_cast<size_t>(std::min<int32_t>(length, static_cast<int32_t>(std::size(text)))));
}

/** The largest unit, with the next smaller one after `separator` when there is one. */
std::wstring span(int64_t minutes, const wchar_t* width, const wchar_t* separator) {
  const int64_t days = minutes / (24 * 60);
  const int64_t hours = minutes / 60 % 24;
  const int64_t rest = minutes % 60;
  if (days > 0) return amount(days, L"day", width) + (separator != nullptr && hours > 0 ? separator + amount(hours, L"hour", width) : L"");
  if (hours > 0) return amount(hours, L"hour", width) + (separator != nullptr && rest > 0 ? separator + amount(rest, L"minute", width) : L"");
  return amount(rest, L"minute", width);
}

} // namespace

DateLabel dateLabel(double date, SwiftUIDateStyle style, double now) {
  if (!std::isfinite(date)) return {};
  switch (style) {
    case SwiftUIDateStyle::TIME:
      return {absolute(date, L"hour minute"), std::nullopt};
    case SwiftUIDateStyle::DATE:
      return {absolute(date, L"month day year"), std::nullopt};
    default:
      break;
  }
  const double left = date - now;
  const double distance = std::abs(left);
  auto minutes = static_cast<int64_t>(distance / kMinute);
  double changesAt = left > 0 ? date - static_cast<double>(minutes) * kMinute : date + static_cast<double>(minutes + 1) * kMinute;
  // The last minute before the date reads 1, not 0: nothing has ended yet.
  if (left > 0 && minutes == 0) {
    minutes = 1;
    changesAt = date;
  }
  if (changesAt <= now) changesAt = now + kMinute;
  if (style == SwiftUIDateStyle::OFFSET) return {(left > 0 ? L"+" : L"-") + span(minutes, kFull, nullptr), changesAt};
  // About as wide as the 1:24:51 a widget is laid out for on Apple's platforms.
  if (style == SwiftUIDateStyle::TIMER) return {span(minutes, kNarrow, L" "), changesAt};
  return {span(minutes, kShort, L", "), changesAt};
}

} // namespace margelo::nitro::swiftui
