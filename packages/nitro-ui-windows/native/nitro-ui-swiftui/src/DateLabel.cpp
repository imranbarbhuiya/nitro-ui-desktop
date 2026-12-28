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

/** Such as `23 min`, or `2 hours` when `full`. */
std::wstring amount(int64_t value, const wchar_t* unit, bool full) {
  const std::wstring skeleton = std::wstring(L"measure-unit/duration-") + unit + (full ? L" unit-width-full-name" : L" unit-width-short");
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

/** The largest unit, with the next smaller one when `both`. */
std::wstring span(int64_t minutes, bool both, bool full) {
  const int64_t days = minutes / (24 * 60);
  const int64_t hours = minutes / 60 % 24;
  const int64_t rest = minutes % 60;
  if (days > 0) return amount(days, L"day", full) + (both && hours > 0 ? L", " + amount(hours, L"hour", full) : L"");
  if (hours > 0) return amount(hours, L"hour", full) + (both && rest > 0 ? L", " + amount(rest, L"minute", full) : L"");
  return amount(rest, L"minute", full);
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
  const bool offset = style == SwiftUIDateStyle::OFFSET;
  std::wstring text = span(minutes, !offset, offset);
  if (offset) text = (left > 0 ? L"+" : L"-") + text;
  return {text, changesAt};
}

} // namespace margelo::nitro::swiftui
