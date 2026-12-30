// Hermes' Intl backend for Windows, on the ICU that Windows itself ships (icu.dll, Windows 10 2004 and later). Hermes has
// backends for Apple and Android only. CMake adds this file to Hermes' own hermesBCP47Parser target, so it is compiled with
// Hermes' flags and headers. The section numbers are ECMA-402's (https://402.ecma-international.org).

#include "hermes/Platform/Intl/BCP47Parser.h"
#include "hermes/Platform/Intl/PlatformIntl.h"

#define WIN32_LEAN_AND_MEAN
#ifndef NOMINMAX
#define NOMINMAX
#endif
// Windows 10 2004, the oldest Windows an app runs on: <icu.h> hides what its ICU (64) doesn't have.
#undef NTDDI_VERSION
#undef _WIN32_WINNT
#undef WINVER
#define _WIN32_WINNT 0x0A00
#define WINVER 0x0A00
#define NTDDI_VERSION 0x0A000008
#include <windows.h>

#include <delayimp.h>
#include <icu.h>

#include <algorithm>
#include <cmath>
#include <functional>
#include <limits>
#include <map>
#include <memory>
#include <mutex>
#include <optional>
#include <string>
#include <string_view>
#include <unordered_map>
#include <unordered_set>
#include <vector>

namespace hermes {
namespace platform_intl {
namespace {

// ---------------------------------------------------------------------------- ICU helpers

template <auto Close>
struct Closer {
  template <typename T>
  void operator()(T* handle) const {
    Close(handle);
  }
};
using Enumeration = std::unique_ptr<UEnumeration, Closer<uenum_close>>;
using PatternGenerator = std::unique_ptr<UDateTimePatternGenerator, Closer<udatpg_close>>;
using FieldPositions = std::unique_ptr<UFieldPositionIterator, Closer<ufieldpositer_close>>;

/**
 Finds every ICU function this file calls, once. They are delay-loaded (cmake.ts), and the stub LLD makes for the first call
 of each loses its floating-point arguments: a first number or date would be formatted as 0. Call it before one that takes a
 double.
 */
void bindIcu() {
  static const HRESULT bound = __HrLoadAllImportsForDll("icu.dll");
  static_cast<void>(bound);
}

/** Runs an ICU function that fills a buffer, again with a larger one if it needs that. Empty if the function fails. */
template <typename Char, typename Fill>
std::basic_string<Char> filled(Fill fill) {
  std::basic_string<Char> text(128, Char(0));
  while (true) {
    UErrorCode status = U_ZERO_ERROR;
    const int32_t length = fill(text.data(), static_cast<int32_t>(text.size()), &status);
    if (status == U_BUFFER_OVERFLOW_ERROR && length > static_cast<int32_t>(text.size())) {
      text.resize(length);
      continue;
    }
    if (U_FAILURE(status)) return {};
    text.resize(length);
    return text;
  }
}

/** Locale ids, keywords and language tags are ASCII. */
std::u16string wide(std::string_view ascii) {
  return std::u16string(ascii.begin(), ascii.end());
}
std::string narrow(std::u16string_view ascii) {
  std::string text;
  text.reserve(ascii.size());
  for (char16_t unit : ascii) text.push_back(unit < 0x80 ? static_cast<char>(unit) : '?');
  return text;
}

std::u16string asciiCase(std::u16string_view text, char16_t first, char16_t last, int shift) {
  std::u16string result(text);
  for (char16_t& unit : result) {
    if (unit >= first && unit <= last) unit = static_cast<char16_t>(unit + shift);
  }
  return result;
}
std::u16string upper(std::u16string_view text) {
  return asciiCase(text, u'a', u'z', 'A' - 'a');
}
std::u16string lower(std::u16string_view text) {
  return asciiCase(text, u'A', u'Z', 'a' - 'A');
}

/** ICU's id of a language tag: `de-DE-u-nu-latn` is `de_DE@numbers=latn`. */
std::string icuLocale(std::u16string_view tag) {
  const std::string ascii = narrow(tag);
  return filled<char>([&](char* buffer, int32_t capacity, UErrorCode* status) {
    return uloc_forLanguageTag(ascii.c_str(), buffer, capacity, nullptr, status);
  });
}

/** The values ICU has for a locale keyword, as language tags name them: `gregory`, not `gregorian`. */
std::unordered_set<std::u16string> keywordValues(const char* keyword, UEnumeration* opened) {
  std::unordered_set<std::u16string> values;
  const Enumeration enumeration(opened);
  if (enumeration == nullptr) return values;
  UErrorCode status = U_ZERO_ERROR;
  while (const char* value = uenum_next(enumeration.get(), nullptr, &status)) {
    const char* type = uloc_toUnicodeLocaleType(keyword, value);
    values.insert(wide(type != nullptr ? type : value));
  }
  return values;
}

// ---------------------------------------------------------------------------- Locales

/** Every language tag ICU has data for, without extensions. */
const std::unordered_set<std::u16string>& availableLocales() {
  static const auto* locales = [] {
    auto* tags = new std::unordered_set<std::u16string>();
    const auto add = [&](const char* id) {
      const std::string tag = filled<char>([&](char* buffer, int32_t capacity, UErrorCode* status) {
        return uloc_toLanguageTag(id, buffer, capacity, false, status);
      });
      if (!tag.empty() && tag.find("-u-") == std::string::npos) tags->insert(wide(tag));
    };
    const int32_t count = uloc_countAvailable();
    for (int32_t index = 0; index < count; index++) {
      const char* id = uloc_getAvailable(index);
      add(id);
      // ICU lists zh_Hant_TW but not its alias zh_TW. Without it, zh-TW would fall back to zh, which is Simplified.
      const auto part = [&](auto get) {
        return filled<char>([&](char* buffer, int32_t capacity, UErrorCode* status) { return get(id, buffer, capacity, status); });
      };
      const std::string script = part(uloc_getScript);
      const std::string country = part(uloc_getCountry);
      if (script.empty() || country.empty()) continue;
      const std::string alias = part(uloc_getLanguage) + "_" + country;
      const std::string likely = filled<char>([&](char* buffer, int32_t capacity, UErrorCode* status) {
        return uloc_addLikelySubtags(alias.c_str(), buffer, capacity, status);
      });
      if (likely == id) add(alias.c_str());
    }
    add("no"); // Norwegian: an alias of nb in older versions, so not listed there
    return tags;
  }();
  return *locales;
}

/** 9.2.2 BestAvailableLocale. Also drops extensions: no available locale has one. */
std::optional<std::u16string> bestAvailableLocale(std::u16string candidate) {
  const auto& available = availableLocales();
  while (available.count(candidate) == 0) {
    size_t end = candidate.rfind(u'-');
    if (end == std::u16string::npos) return std::nullopt;
    if (end >= 2 && candidate[end - 2] == u'-') end -= 2;
    candidate.resize(end);
  }
  return candidate;
}

/** The user's regional format, as Windows names it. Read each time: the user can change it while the app runs. */
std::u16string windowsLocaleName() {
  wchar_t name[LOCALE_NAME_MAX_LENGTH] = {};
  const int length = GetUserDefaultLocaleName(name, LOCALE_NAME_MAX_LENGTH);
  return length > 1 ? std::u16string(name, name + length - 1) : std::u16string();
}

/** 6.2.4 DefaultLocale. */
std::u16string defaultLocale() {
  std::u16string name = windowsLocaleName();
  // A sort order after the name, such as de-DE_phoneb.
  if (const size_t sort = name.find(u'_'); sort != std::u16string::npos) name.resize(sort);
  if (const auto parsed = ParsedLocaleIdentifier::parse(name)) {
    if (auto locale = bestAvailableLocale(parsed->canonicalize())) return *locale;
  }
  return u"en-US";
}

/** 9.2.1 CanonicalizeLocaleList. */
vm::CallResult<std::vector<std::u16string>> canonicalizeLocaleList(vm::Runtime& runtime, const std::vector<std::u16string>& locales) {
  std::vector<std::u16string> seen;
  for (const std::u16string& locale : locales) {
    const auto parsed = ParsedLocaleIdentifier::parse(locale);
    if (!parsed) {
      return runtime.raiseRangeError(vm::TwineChar16("Invalid language tag: ") + vm::TwineChar16(locale.c_str()));
    }
    std::u16string tag = parsed->canonicalize();
    if (std::find(seen.begin(), seen.end(), tag) == seen.end()) seen.push_back(std::move(tag));
  }
  return seen;
}

struct ResolvedLocale {
  /** What resolvedOptions() reports: the locale with the extensions that took effect. */
  std::u16string tag;
  /** The available locale, without extensions. */
  std::u16string dataTag;
  std::map<std::u16string, std::u16string> keywords;

  std::optional<std::u16string> keyword(const std::u16string& key) const {
    const auto found = keywords.find(key);
    return found == keywords.end() ? std::nullopt : std::optional(found->second);
  }
  /** ICU's id with the values of `keys`. */
  std::string icuId(std::initializer_list<std::u16string_view> keys) const {
    std::u16string extension;
    for (const auto key : keys) {
      if (const auto value = keyword(std::u16string(key))) extension.append(u"-").append(key).append(u"-").append(*value);
    }
    return icuLocale(extension.empty() ? dataTag : dataTag + u"-u" + extension);
  }
};

/** Whether the data of the locale (without extensions) has `value` for the extension key. */
using SupportsKeyword = bool (*)(const std::u16string& dataTag, std::u16string_view key, const std::u16string& value);

/** 9.2.7 ResolveLocale, with the lookup matcher. `keys` are in alphabetical order. */
ResolvedLocale resolveLocale(const std::vector<std::u16string>& requested, const std::map<std::u16string, std::u16string>& options,
                             std::initializer_list<std::u16string_view> keys, SupportsKeyword supports) {
  ResolvedLocale result;
  std::map<std::u16string, std::u16string> extensions;
  for (const std::u16string& locale : requested) {
    if (auto available = bestAvailableLocale(locale)) {
      result.dataTag = std::move(*available);
      extensions = ParsedLocaleIdentifier::parse(locale)->unicodeExtensionKeywords;
      break;
    }
  }
  if (result.dataTag.empty()) result.dataTag = defaultLocale();
  std::u16string used;
  for (const auto keyView : keys) {
    const std::u16string key(keyView);
    std::optional<std::u16string> value;
    std::u16string addition;
    if (const auto found = extensions.find(key); found != extensions.end()) {
      const std::u16string requestedValue = found->second.empty() ? u"true" : found->second;
      if (supports(result.dataTag, key, requestedValue)) {
        value = requestedValue;
        addition = u"-" + key + (requestedValue == u"true" ? u"" : u"-" + requestedValue);
      }
    }
    if (const auto option = options.find(key); option != options.end() && option->second != value && supports(result.dataTag, key, option->second)) {
      value = option->second;
      addition.clear();
    }
    if (value) result.keywords.emplace(key, *value);
    used += addition;
  }
  result.tag = used.empty() ? result.dataTag : result.dataTag + u"-u" + used;
  return result;
}

bool supportsNumberingSystem(const std::u16string& name) {
  UErrorCode status = U_ZERO_ERROR;
  UNumberingSystem* system = unumsys_openByName(narrow(name).c_str(), &status);
  // An algorithmic one, such as Roman numerals, has no digits to format with.
  const bool supported = U_SUCCESS(status) && system != nullptr && !unumsys_isAlgorithmic(system);
  if (system != nullptr) unumsys_close(system);
  return supported;
}

std::u16string numberingSystem(const std::string& icuId) {
  UErrorCode status = U_ZERO_ERROR;
  UNumberingSystem* system = unumsys_open(icuId.c_str(), &status);
  std::u16string name = U_SUCCESS(status) && system != nullptr ? wide(unumsys_getName(system)) : u"latn";
  if (system != nullptr) unumsys_close(system);
  return name;
}

// ---------------------------------------------------------------------------- Options

using Values = std::initializer_list<std::u16string_view>;

/** Reads options (9.2.12 to 9.2.14). The first invalid one raises a RangeError; from then on `failed` is true. */
class OptionReader {
 public:
  OptionReader(vm::Runtime& runtime, const Options& options) : _runtime(runtime), _options(options) {}

  bool failed() const {
    return _failed;
  }

  std::optional<std::u16string> string(const std::u16string& name, Values values = {}) {
    const Option* option = find(name);
    if (option == nullptr) return std::nullopt;
    const std::u16string& value = option->getString();
    if (values.size() != 0 && std::find(values.begin(), values.end(), value) == values.end()) {
      fail(name);
      return std::nullopt;
    }
    return value;
  }

  /** The value of a Unicode extension key: 3 to 8 letters or digits, or more of those after a dash. */
  std::optional<std::u16string> extensionType(const std::u16string& name) {
    auto value = string(name);
    if (!value) return std::nullopt;
    value = lower(*value);
    if (!isUnicodeExtensionType(*value)) {
      fail(name);
      return std::nullopt;
    }
    return value;
  }

  std::optional<bool> boolean(const std::u16string& name) {
    const Option* option = find(name);
    return option == nullptr ? std::nullopt : std::optional(option->getBool());
  }

  std::optional<int> number(const std::u16string& name, int minimum, int maximum) {
    const Option* option = find(name);
    if (option == nullptr) return std::nullopt;
    const double value = option->getNumber();
    if (!(value >= minimum && value <= maximum)) {
      fail(name);
      return std::nullopt;
    }
    return static_cast<int>(std::floor(value));
  }

  void fail(const std::u16string& name) {
    if (_failed) return;
    _failed = true;
    (void)_runtime.raiseRangeError(vm::TwineChar16(name.c_str()) + vm::TwineChar16(" value is invalid."));
  }

 private:
  const Option* find(const std::u16string& name) const {
    const auto found = _failed ? _options.end() : _options.find(name);
    return found == _options.end() ? nullptr : &found->second;
  }

  vm::Runtime& _runtime;
  const Options& _options;
  bool _failed = false;
};

void put(Options& options, const char16_t* name, const std::optional<std::u16string>& value) {
  if (value) options.emplace(name, *value);
}

// ---------------------------------------------------------------------------- Formatters used again

/**
 `toLocaleString()` and `localeCompare()` create a formatter or collator per call, and opening one in ICU costs far more
 than using it. So the last few of each kind stay open, per thread, by what they were created from.
 */
template <typename Data, typename Create>
std::shared_ptr<Data> reuse(std::u16string key, Create create) {
  constexpr size_t kept = 8;
  thread_local std::vector<std::pair<std::u16string, std::shared_ptr<Data>>> recent;
  const auto found = std::find_if(recent.begin(), recent.end(), [&](const auto& entry) { return entry.first == key; });
  if (found != recent.end()) {
    std::rotate(found, found + 1, recent.end());
    return recent.back().second;
  }
  std::shared_ptr<Data> data = create();
  if (data == nullptr) return nullptr;
  if (recent.size() == kept) recent.erase(recent.begin());
  recent.emplace_back(std::move(key), data);
  return data;
}

std::u16string reuseKey(const std::vector<std::u16string>& locales, const Options& options) {
  std::u16string key = windowsLocaleName();
  for (const std::u16string& locale : locales) key.append(u"\n").append(locale);
  std::vector<const Options::value_type*> sorted;
  for (const auto& option : options) sorted.push_back(&option);
  std::sort(sorted.begin(), sorted.end(), [](const auto* a, const auto* b) { return a->first < b->first; });
  for (const auto* option : sorted) {
    key.append(u"\t").append(option->first).append(u"=");
    if (option->second.isString()) key.append(option->second.getString());
    else if (option->second.isBool()) key.append(option->second.getBool() ? u"true" : u"false");
    else key.append(wide(std::to_string(option->second.getNumber())));
  }
  return key;
}

/** 9.2.10 SupportedLocales, the same for every constructor. */
vm::CallResult<std::vector<std::u16string>> supportedLocales(vm::Runtime& runtime, const std::vector<std::u16string>& locales, const Options& options) {
  auto requested = canonicalizeLocaleList(runtime, locales);
  if (requested == vm::ExecutionStatus::EXCEPTION) return vm::ExecutionStatus::EXCEPTION;
  OptionReader reader(runtime, options);
  reader.string(u"localeMatcher", {u"lookup", u"best fit"});
  if (reader.failed()) return vm::ExecutionStatus::EXCEPTION;
  std::vector<std::u16string> supported;
  for (std::u16string& locale : *requested) {
    if (bestAvailableLocale(locale)) supported.push_back(std::move(locale));
  }
  return supported;
}

// ---------------------------------------------------------------------------- Parts

struct Region {
  int32_t begin;
  int32_t end;
  const char16_t* type;
};

/** Splits `text` at its regions. One inside another, such as a grouping separator in an integer, splits the outer one. */
std::vector<Part> partsOf(const std::u16string& text, std::vector<Region> regions) {
  std::stable_sort(regions.begin(), regions.end(), [](const Region& a, const Region& b) { return a.end - a.begin > b.end - b.begin; });
  std::vector<const Region*> owners(text.size(), nullptr);
  for (const Region& region : regions) std::fill(owners.begin() + region.begin, owners.begin() + region.end, &region);
  std::vector<Part> parts;
  for (size_t begin = 0; begin < text.size();) {
    size_t end = begin + 1;
    while (end < text.size() && owners[end] == owners[begin]) end++;
    parts.push_back({{u"type", owners[begin] == nullptr ? u"literal" : owners[begin]->type}, {u"value", text.substr(begin, end - begin)}});
    begin = end;
  }
  return parts;
}

template <typename TypeOf>
std::vector<Region> regionsOf(UFieldPositionIterator* positions, TypeOf typeOf) {
  std::vector<Region> regions;
  int32_t begin = 0;
  int32_t end = 0;
  for (int32_t field = ufieldpositer_next(positions, &begin, &end); field >= 0; field = ufieldpositer_next(positions, &begin, &end)) {
    regions.push_back({begin, end, typeOf(field)});
  }
  return regions;
}

// ---------------------------------------------------------------------------- Intl.Collator

struct CollatorData {
  std::unique_ptr<UCollator, Closer<ucol_close>> collator;
  Options resolved;
};

bool supportsCollatorKeyword(const std::u16string& dataTag, std::u16string_view key, const std::u16string& value) {
  if (key == u"kn") return value == u"true" || value == u"false";
  if (key == u"kf") return value == u"upper" || value == u"lower" || value == u"false";
  // `standard` and `search` aren't collations to ask for (10.2.3).
  if (value == u"standard" || value == u"search") return false;
  UErrorCode status = U_ZERO_ERROR;
  return keywordValues("collation", ucol_getKeywordValuesForLocale("collation", icuLocale(dataTag).c_str(), false, &status)).count(value) != 0;
}

/** 10.1.2 InitializeCollator. */
std::shared_ptr<CollatorData> createCollator(vm::Runtime& runtime, const std::vector<std::u16string>& locales, const Options& options) {
  const auto requested = canonicalizeLocaleList(runtime, locales);
  if (requested == vm::ExecutionStatus::EXCEPTION) return nullptr;
  OptionReader reader(runtime, options);
  const std::u16string usage = reader.string(u"usage", {u"sort", u"search"}).value_or(u"sort");
  reader.string(u"localeMatcher", {u"lookup", u"best fit"});
  std::map<std::u16string, std::u16string> keywords;
  if (auto collation = reader.extensionType(u"collation")) keywords.emplace(u"co", std::move(*collation));
  if (const auto numeric = reader.boolean(u"numeric")) keywords.emplace(u"kn", *numeric ? u"true" : u"false");
  if (auto caseFirst = reader.string(u"caseFirst", {u"upper", u"lower", u"false"})) keywords.emplace(u"kf", std::move(*caseFirst));
  const std::u16string sensitivity = reader.string(u"sensitivity", {u"base", u"accent", u"case", u"variant"}).value_or(u"variant");
  const auto ignorePunctuation = reader.boolean(u"ignorePunctuation");
  if (reader.failed()) return nullptr;

  const ResolvedLocale locale = resolveLocale(*requested, keywords, {u"co", u"kf", u"kn"}, supportsCollatorKeyword);
  const bool numeric = locale.keyword(u"kn") == u"true";
  const auto caseFirstAsked = locale.keyword(u"kf");
  const std::string id = usage == u"search" ? icuLocale(locale.dataTag + u"-u-co-search") : locale.icuId({u"co"});

  auto data = std::make_shared<CollatorData>();
  UErrorCode status = U_ZERO_ERROR;
  data->collator.reset(ucol_open(id.c_str(), &status));
  UCollator* collator = data->collator.get();
  ucol_setAttribute(collator, UCOL_NORMALIZATION_MODE, UCOL_ON, &status);
  if (numeric) ucol_setAttribute(collator, UCOL_NUMERIC_COLLATION, UCOL_ON, &status);
  if (caseFirstAsked) {
    ucol_setAttribute(collator, UCOL_CASE_FIRST, *caseFirstAsked == u"upper" ? UCOL_UPPER_FIRST : *caseFirstAsked == u"lower" ? UCOL_LOWER_FIRST : UCOL_OFF, &status);
  }
  const UCollationStrength strength = sensitivity == u"accent" ? UCOL_SECONDARY : sensitivity == u"variant" ? UCOL_TERTIARY : UCOL_PRIMARY;
  ucol_setAttribute(collator, UCOL_STRENGTH, strength, &status);
  if (sensitivity == u"case") ucol_setAttribute(collator, UCOL_CASE_LEVEL, UCOL_ON, &status);
  if (ignorePunctuation) ucol_setAttribute(collator, UCOL_ALTERNATE_HANDLING, *ignorePunctuation ? UCOL_SHIFTED : UCOL_NON_IGNORABLE, &status);
  // Thai ignores punctuation unless told otherwise.
  // Danish and Maltese have upper case first.
  const UColAttributeValue firstCase = ucol_getAttribute(collator, UCOL_CASE_FIRST, &status);
  const bool ignores = U_SUCCESS(status) && ucol_getAttribute(collator, UCOL_ALTERNATE_HANDLING, &status) == UCOL_SHIFTED;
  if (U_FAILURE(status)) {
    (void)runtime.raiseRangeError("Windows can't compare text in this locale.");
    return nullptr;
  }

  data->resolved.emplace(u"locale", locale.tag);
  data->resolved.emplace(u"usage", usage);
  data->resolved.emplace(u"sensitivity", sensitivity);
  data->resolved.emplace(u"ignorePunctuation", ignores);
  data->resolved.emplace(u"collation", usage == u"search" ? u"default" : locale.keyword(u"co").value_or(u"default"));
  data->resolved.emplace(u"numeric", numeric);
  data->resolved.emplace(u"caseFirst", std::u16string(firstCase == UCOL_UPPER_FIRST ? u"upper" : firstCase == UCOL_LOWER_FIRST ? u"lower" : u"false"));
  return data;
}

class CollatorWindows : public Collator {
 public:
  explicit CollatorWindows(std::shared_ptr<CollatorData> data) : data(std::move(data)) {}
  const std::shared_ptr<CollatorData> data;
};

// ---------------------------------------------------------------------------- Intl.DateTimeFormat

struct DateTimeFormatData {
  std::unique_ptr<UDateFormat, Closer<udat_close>> format;
  Options resolved;
  /** ICU changes a date format while it formats. */
  std::mutex mutex;
};

/** The time zone Windows is set to, as a key: read each time, as the user can change it while the app runs. */
struct WindowsTimeZone {
  std::u16string name;
  /** Set if the user turned off adjusting for daylight saving time: the minutes from local time to UTC. */
  std::optional<long> fixedBias;

  static WindowsTimeZone current() {
    DYNAMIC_TIME_ZONE_INFORMATION information = {};
    GetDynamicTimeZoneInformation(&information);
    const std::wstring_view name(information.TimeZoneKeyName);
    return {std::u16string(name.begin(), name.end()),
            information.DynamicDaylightTimeDisabled ? std::optional<long>(information.Bias + information.StandardBias) : std::nullopt};
  }

  std::u16string key() const {
    return name + (fixedBias ? wide(std::to_string(*fixedBias)) : std::u16string());
  }

  /** Its IANA name. */
  std::u16string iana() const {
    if (fixedBias && *fixedBias % 60 == 0) {
      const long hours = *fixedBias / 60;
      return hours == 0 ? std::u16string(u"UTC") : wide((hours > 0 ? "Etc/GMT+" : "Etc/GMT") + std::to_string(hours));
    }
    wchar_t region[3] = {};
    GetUserDefaultGeoName(region, 3);
    const std::u16string id = filled<char16_t>([&](char16_t* buffer, int32_t capacity, UErrorCode* status) {
      return ucal_getTimeZoneIDForWindowsID(name.c_str(), static_cast<int32_t>(name.size()), narrow(std::u16string(region, region + wcslen(region))).c_str(),
                                            buffer, capacity, status);
    });
    return id.empty() ? u"UTC" : id;
  }
};

/** The IANA name written as the database writes it (names are case-insensitive), `UTC` for its aliases, or nothing for an unknown one. */
std::optional<std::u16string> knownTimeZone(std::u16string_view requested) {
  static const auto* names = [] {
    auto* known = new std::unordered_map<std::u16string, std::u16string>();
    UErrorCode status = U_ZERO_ERROR;
    const Enumeration enumeration(ucal_openTimeZoneIDEnumeration(UCAL_ZONE_TYPE_ANY, nullptr, nullptr, &status));
    int32_t length = 0;
    while (const char16_t* name = enumeration == nullptr ? nullptr : uenum_unext(enumeration.get(), &length, &status)) {
      known->emplace(upper({name, static_cast<size_t>(length)}), std::u16string(name, length));
    }
    return known;
  }();
  const auto found = names->find(upper(requested));
  if (found == names->end()) return std::nullopt;
  const std::u16string canonical = filled<char16_t>([&](char16_t* buffer, int32_t capacity, UErrorCode* status) {
    return ucal_getCanonicalTimeZoneID(found->second.c_str(), static_cast<int32_t>(found->second.size()), buffer, capacity, nullptr, status);
  });
  return canonical == u"Etc/UTC" || canonical == u"Etc/GMT" ? u"UTC" : found->second;
}

/** An offset from UTC used as a time zone (`+05:30`, `+0530` or `-08`), written as `+05:30`, or nothing for any other text. */
std::optional<std::u16string> offsetTimeZone(std::u16string_view text) {
  if (text.empty() || (text[0] != u'+' && text[0] != u'-')) return std::nullopt;
  std::u16string digits(text.substr(1));
  if (digits.size() == 5 && digits[2] == u':') digits.erase(2, 1);
  if (digits.size() == 2) digits += u"00";
  if (digits.size() != 4 || !std::all_of(digits.begin(), digits.end(), [](char16_t unit) { return unit >= u'0' && unit <= u'9'; })) return std::nullopt;
  if (digits.compare(0, 2, u"23") > 0 || digits[2] > u'5') return std::nullopt;
  const bool negative = text[0] == u'-' && digits != u"0000";
  return (negative ? u"-" : u"+") + digits.substr(0, 2) + u":" + digits.substr(2);
}

bool supportsDateKeyword(const std::u16string&, std::u16string_view key, const std::u16string& value) {
  if (key == u"nu") return supportsNumberingSystem(value);
  if (key == u"hc") return value.empty() || value == u"h11" || value == u"h12" || value == u"h23" || value == u"h24";
  static const auto* calendars = [] {
    UErrorCode status = U_ZERO_ERROR;
    return new std::unordered_set<std::u16string>(keywordValues("calendar", ucal_getKeywordValuesForLocale("calendar", "", false, &status)));
  }();
  return calendars->count(value) != 0;
}

/** Calls `visit(letter, begin, length)` for each run of one letter outside quotes in a date pattern. */
template <typename Visit>
void eachField(const std::u16string& pattern, Visit visit) {
  bool quoted = false;
  for (size_t begin = 0; begin < pattern.size();) {
    const char16_t letter = pattern[begin];
    size_t end = begin + 1;
    if (letter == u'\'') {
      quoted = !quoted;
    } else if (!quoted && ((letter >= u'a' && letter <= u'z') || (letter >= u'A' && letter <= u'Z'))) {
      while (end < pattern.size() && pattern[end] == letter) end++;
      visit(letter, begin, end - begin);
    }
    begin = end;
  }
}

struct HourCycle {
  const char16_t* name;
  char16_t letter;
  bool twelve;
};
constexpr HourCycle hourCycles[] = {{u"h12", u'h', true}, {u"h23", u'H', false}, {u"h11", u'K', true}, {u"h24", u'k', false}};

const HourCycle* hourCycleOf(const std::u16string& pattern) {
  const HourCycle* found = nullptr;
  eachField(pattern, [&](char16_t letter, size_t, size_t) {
    for (const HourCycle& cycle : hourCycles) {
      if (cycle.letter == letter) found = &cycle;
    }
  });
  return found;
}

std::u16string withHourCycle(std::u16string pattern, const HourCycle& cycle) {
  const std::u16string source = pattern;
  eachField(source, [&](char16_t letter, size_t begin, size_t length) {
    for (const HourCycle& other : hourCycles) {
      if (other.letter == letter) std::fill_n(pattern.begin() + begin, length, cycle.letter);
    }
  });
  return pattern;
}

std::u16string bestPattern(UDateTimePatternGenerator* generator, const std::u16string& skeleton, UDateTimePatternMatchOptions match) {
  return filled<char16_t>([&](char16_t* buffer, int32_t capacity, UErrorCode* status) {
    return udatpg_getBestPatternWithOptions(generator, skeleton.c_str(), static_cast<int32_t>(skeleton.size()), match, buffer, capacity, status);
  });
}

/** The options of 11.1.2 that name a part of the date, and the letters each value has in an ICU skeleton. */
struct DateField {
  const char16_t* name;
  std::vector<std::pair<std::u16string_view, std::u16string_view>> letters;
};
const std::vector<DateField>& dateFields() {
  static const auto* fields = new std::vector<DateField>{
      {u"weekday", {{u"narrow", u"EEEEE"}, {u"short", u"EEE"}, {u"long", u"EEEE"}}},
      {u"era", {{u"narrow", u"GGGGG"}, {u"short", u"G"}, {u"long", u"GGGG"}}},
      {u"year", {{u"2-digit", u"yy"}, {u"numeric", u"y"}}},
      {u"month", {{u"2-digit", u"MM"}, {u"numeric", u"M"}, {u"narrow", u"MMMMM"}, {u"short", u"MMM"}, {u"long", u"MMMM"}}},
      {u"day", {{u"2-digit", u"dd"}, {u"numeric", u"d"}}},
      {u"dayPeriod", {{u"narrow", u"BBBBB"}, {u"short", u"B"}, {u"long", u"BBBB"}}},
      {u"hour", {{u"2-digit", u"hh"}, {u"numeric", u"h"}}}, // in the hour cycle's own letter
      {u"minute", {{u"2-digit", u"mm"}, {u"numeric", u"m"}}},
      {u"second", {{u"2-digit", u"ss"}, {u"numeric", u"s"}}},
      {u"timeZoneName",
       {{u"short", u"z"}, {u"long", u"zzzz"}, {u"shortOffset", u"O"}, {u"longOffset", u"OOOO"}, {u"shortGeneric", u"v"}, {u"longGeneric", u"vvvv"}}},
  };
  return *fields;
}

/** What resolvedOptions() reports of the pattern a format ended up with. */
void putDateFields(Options& resolved, const std::u16string& pattern) {
  eachField(pattern, [&](char16_t letter, size_t, size_t length) {
    if (letter == u'S') {
      resolved.emplace(u"fractionalSecondDigits", static_cast<double>(length));
      return;
    }
    if (letter == u'H' || letter == u'K' || letter == u'k') letter = u'h';
    if (letter == u'L') letter = u'M';
    if (letter == u'c') letter = u'E';
    if (letter == u'u' || letter == u'r' || letter == u'U') letter = u'y';
    // One, two and three letters are the same for text, such as a weekday.
    const bool text = letter == u'E' || letter == u'G' || letter == u'B' || letter == u'z';
    for (const DateField& field : dateFields()) {
      for (const auto& [value, letters] : field.letters) {
        if (letters[0] == letter && (letters.size() == length || (text && length < 4 && letters.size() < 4))) resolved.emplace(field.name, std::u16string(value));
      }
    }
  });
}

UDateFormatStyle dateFormatStyle(const std::optional<std::u16string>& style) {
  if (!style) return UDAT_NONE;
  return *style == u"full" ? UDAT_FULL : *style == u"long" ? UDAT_LONG : *style == u"medium" ? UDAT_MEDIUM : UDAT_SHORT;
}

/** 11.1.2 InitializeDateTimeFormat. */
std::shared_ptr<DateTimeFormatData> createDateTimeFormat(vm::Runtime& runtime, const std::vector<std::u16string>& locales, const Options& options,
                                                         const WindowsTimeZone& windowsTimeZone) {
  const auto requested = canonicalizeLocaleList(runtime, locales);
  if (requested == vm::ExecutionStatus::EXCEPTION) return nullptr;
  OptionReader reader(runtime, options);
  reader.string(u"localeMatcher", {u"lookup", u"best fit"});
  std::map<std::u16string, std::u16string> keywords;
  if (auto calendar = reader.extensionType(u"calendar")) keywords.emplace(u"ca", std::move(*calendar));
  if (auto numbers = reader.extensionType(u"numberingSystem")) keywords.emplace(u"nu", std::move(*numbers));
  const auto hour12 = reader.boolean(u"hour12");
  const auto hourCycle = reader.string(u"hourCycle", {u"h11", u"h12", u"h23", u"h24"});
  if (hourCycle && !hour12) keywords.emplace(u"hc", *hourCycle);
  // Also over the locale's own extension, which then takes no effect.
  if (hour12) keywords.emplace(u"hc", u"");

  std::u16string timeZone;
  std::u16string icuTimeZone;
  if (const auto name = reader.string(u"timeZone")) {
    if (const auto known = knownTimeZone(*name)) {
      timeZone = *known;
    } else if (const auto offset = offsetTimeZone(*name)) {
      timeZone = *offset;
      icuTimeZone = u"GMT" + timeZone;
    } else {
      reader.fail(u"timeZone");
    }
  } else {
    timeZone = windowsTimeZone.iana();
    timeZone = knownTimeZone(timeZone).value_or(timeZone);
  }
  if (icuTimeZone.empty()) icuTimeZone = timeZone;

  // 11.1.1 ToDateTimeOptions: the date, if no part of a date or time is asked for.
  std::u16string skeleton;
  bool hasDateOrTime = false;
  std::optional<std::u16string> hour;
  for (const DateField& field : dateFields()) {
    const std::u16string name = field.name;
    const auto value = reader.string(name);
    if (!value) continue;
    const auto found = std::find_if(field.letters.begin(), field.letters.end(), [&](const auto& entry) { return entry.first == *value; });
    if (found == field.letters.end()) {
      reader.fail(name);
      break;
    }
    if (name != u"era" && name != u"timeZoneName") hasDateOrTime = true;
    if (name == u"hour") hour = found->second;
    else skeleton += found->second;
  }
  if (const auto digits = reader.number(u"fractionalSecondDigits", 1, 3)) {
    skeleton.append(static_cast<size_t>(*digits), u'S');
    hasDateOrTime = true;
  }
  reader.string(u"formatMatcher", {u"basic", u"best fit"});
  const auto dateStyle = reader.string(u"dateStyle", {u"full", u"long", u"medium", u"short"});
  const auto timeStyle = reader.string(u"timeStyle", {u"full", u"long", u"medium", u"short"});
  if (reader.failed()) return nullptr;
  if (!hasDateOrTime) skeleton += u"yMd";

  ResolvedLocale locale = resolveLocale(*requested, keywords, {u"ca", u"hc", u"nu"}, supportsDateKeyword);
  const std::string id = locale.icuId({u"ca", u"nu"});
  UErrorCode status = U_ZERO_ERROR;
  const PatternGenerator generator(udatpg_open(id.c_str(), &status));
  const auto fail = [&]() -> std::shared_ptr<DateTimeFormatData> {
    (void)runtime.raiseRangeError("Windows can't format dates with these options.");
    return nullptr;
  };
  if (U_FAILURE(status)) return fail();

  // The hour cycle asked for, or nothing for the locale's own.
  const HourCycle* cycle = nullptr;
  if (hour12 && *hour12) {
    // Japan counts the hours of a half day from 0.
    const std::string likely = filled<char>([&](char* buffer, int32_t capacity, UErrorCode* result) {
      return uloc_addLikelySubtags(id.c_str(), buffer, capacity, result);
    });
    const std::string country = filled<char>([&](char* buffer, int32_t capacity, UErrorCode* result) {
      return uloc_getCountry(likely.c_str(), buffer, capacity, result);
    });
    cycle = country == "JP" ? &hourCycles[2] : &hourCycles[0];
  } else if (hour12) {
    cycle = &hourCycles[1];
  } else if (const auto asked = locale.keyword(u"hc")) {
    cycle = std::find_if(std::begin(hourCycles), std::end(hourCycles), [&](const HourCycle& entry) { return *asked == entry.name; });
  }

  bindIcu();
  auto data = std::make_shared<DateTimeFormatData>();
  const auto open = [&](UDateFormatStyle time, UDateFormatStyle date, const std::u16string& pattern) {
    data->format.reset(udat_open(time, date, id.c_str(), icuTimeZone.c_str(), static_cast<int32_t>(icuTimeZone.size()), pattern.empty() ? nullptr : pattern.c_str(),
                                 static_cast<int32_t>(pattern.size()), &status));
    return U_SUCCESS(status);
  };
  std::u16string pattern;
  if (dateStyle || timeStyle) {
    if (!open(dateFormatStyle(timeStyle), dateFormatStyle(dateStyle), {})) return fail();
    pattern = filled<char16_t>([&](char16_t* buffer, int32_t capacity, UErrorCode* result) {
      return udat_toPattern(data->format.get(), false, buffer, capacity, result);
    });
    const HourCycle* own = hourCycleOf(pattern);
    if (own != nullptr && cycle != nullptr && own != cycle) {
      if (own->twelve != cycle->twelve) {
        // With or without AM and PM is another pattern, not another letter.
        std::u16string wanted;
        eachField(pattern, [&](char16_t letter, size_t begin, size_t length) {
          if (letter != u'a' && letter != u'b' && letter != u'B') wanted += pattern.substr(begin, length);
        });
        pattern = bestPattern(generator.get(), withHourCycle(wanted, cycle->twelve ? hourCycles[0] : hourCycles[1]), UDATPG_MATCH_NO_OPTIONS);
      }
      pattern = withHourCycle(pattern, *cycle);
      udat_applyPattern(data->format.get(), false, pattern.c_str(), static_cast<int32_t>(pattern.size()));
    }
  } else {
    if (hour) {
      const HourCycle* own = cycle != nullptr ? cycle : hourCycleOf(bestPattern(generator.get(), u"j", UDATPG_MATCH_NO_OPTIONS));
      if (own == nullptr) return fail();
      cycle = own;
      skeleton.append(hour->size(), own->twelve ? u'h' : u'H');
    }
    pattern = bestPattern(generator.get(), skeleton, hour && hour->size() == 2 ? UDATPG_MATCH_HOUR_FIELD_LENGTH : UDATPG_MATCH_NO_OPTIONS);
    if (cycle != nullptr) pattern = withHourCycle(pattern, *cycle);
    if (pattern.empty() || !open(UDAT_PATTERN, UDAT_PATTERN, pattern)) return fail();
  }

  // JavaScript's dates are Gregorian all the way back. ICU's are Julian before October 1582. Other calendars refuse this.
  std::unique_ptr<UCalendar, Closer<ucal_close>> calendar(ucal_clone(udat_getCalendar(data->format.get()), &status));
  if (U_FAILURE(status)) return fail();
  UErrorCode ignored = U_ZERO_ERROR;
  ucal_setGregorianChange(calendar.get(), -8.64e15, &ignored);
  if (U_SUCCESS(ignored)) udat_setCalendar(data->format.get(), calendar.get());
  const char* calendarType = ucal_getType(calendar.get(), &status);
  if (U_FAILURE(status)) return fail();
  const char* calendarName = uloc_toUnicodeLocaleType("calendar", calendarType);

  data->resolved.emplace(u"locale", locale.tag);
  data->resolved.emplace(u"calendar", wide(calendarName != nullptr ? calendarName : calendarType));
  data->resolved.emplace(u"numberingSystem", numberingSystem(id));
  data->resolved.emplace(u"timeZone", timeZone);
  if (const HourCycle* used = hourCycleOf(pattern)) {
    data->resolved.emplace(u"hourCycle", std::u16string(used->name));
    data->resolved.emplace(u"hour12", used->twelve);
  }
  put(data->resolved, u"dateStyle", dateStyle);
  put(data->resolved, u"timeStyle", timeStyle);
  if (!dateStyle && !timeStyle) putDateFields(data->resolved, pattern);
  return data;
}

const char16_t* datePartType(int32_t field) {
  switch (field) {
    case UDAT_ERA_FIELD: return u"era";
    case UDAT_YEAR_FIELD:
    case UDAT_EXTENDED_YEAR_FIELD: return u"year";
    case UDAT_YEAR_NAME_FIELD: return u"yearName";
    case UDAT_MONTH_FIELD:
    case UDAT_STANDALONE_MONTH_FIELD: return u"month";
    case UDAT_DATE_FIELD: return u"day";
    case UDAT_HOUR_OF_DAY1_FIELD:
    case UDAT_HOUR_OF_DAY0_FIELD:
    case UDAT_HOUR1_FIELD:
    case UDAT_HOUR0_FIELD: return u"hour";
    case UDAT_MINUTE_FIELD: return u"minute";
    case UDAT_SECOND_FIELD: return u"second";
    case UDAT_FRACTIONAL_SECOND_FIELD: return u"fractionalSecond";
    case UDAT_DAY_OF_WEEK_FIELD:
    case UDAT_DOW_LOCAL_FIELD:
    case UDAT_STANDALONE_DAY_FIELD: return u"weekday";
    case UDAT_AM_PM_FIELD:
    case UDAT_AM_PM_MIDNIGHT_NOON_FIELD:
    case UDAT_FLEXIBLE_DAY_PERIOD_FIELD: return u"dayPeriod";
    case UDAT_TIMEZONE_FIELD:
    case UDAT_TIMEZONE_RFC_FIELD:
    case UDAT_TIMEZONE_GENERIC_FIELD:
    case UDAT_TIMEZONE_SPECIAL_FIELD:
    case UDAT_TIMEZONE_LOCALIZED_GMT_OFFSET_FIELD: return u"timeZoneName";
    // The Gregorian year of a year that has a name, in the Chinese calendar. ICU numbers it 34 but doesn't declare it.
    case 34: return u"relatedYear";
    default: return u"literal";
  }
}

class DateTimeFormatWindows : public DateTimeFormat {
 public:
  explicit DateTimeFormatWindows(std::shared_ptr<DateTimeFormatData> data) : data(std::move(data)) {}
  const std::shared_ptr<DateTimeFormatData> data;

  std::u16string text(double time, UFieldPositionIterator* positions) const {
    if (std::isnan(time)) return u"Invalid Date";
    const std::lock_guard lock(data->mutex);
    std::u16string text = filled<char16_t>([&](char16_t* buffer, int32_t capacity, UErrorCode* status) {
      return udat_formatForFields(data->format.get(), time, buffer, capacity, positions, status);
    });
    // Newer ICU data has a narrow no-break space before AM and PM. Browsers write the plain space apps look for.
    std::replace(text.begin(), text.end(), u'\u202F', u' ');
    return text;
  }
};

// ---------------------------------------------------------------------------- Intl.NumberFormat

struct NumberFormatData {
  using Formatter = std::unique_ptr<UNumberFormatter, Closer<unumf_close>>;
  Formatter format;
  /** For what isn't negative, with `signDisplay: 'negative'`: no single setting of ICU 64 hides the sign of -0 alone. */
  Formatter unsignedFormat;
  Options resolved;
  bool unit = false;
};

bool supportsNumberKeyword(const std::u16string&, std::u16string_view, const std::u16string& value) {
  return supportsNumberingSystem(value);
}

/** ICU's name of a unit from table 2 of 6.5.2 (`length-meter`), or nothing for any other. */
std::optional<std::u16string> icuUnit(std::u16string_view unit) {
  static const auto* units = [] {
    auto* types = new std::unordered_map<std::u16string_view, std::u16string_view>();
    const auto add = [&](std::u16string_view type, Values names) {
      for (const auto name : names) types->emplace(name, type);
    };
    add(u"angle", {u"degree"});
    add(u"area", {u"acre", u"hectare"});
    add(u"concentr", {u"percent"});
    add(u"digital", {u"bit", u"byte", u"kilobit", u"kilobyte", u"megabit", u"megabyte", u"gigabit", u"gigabyte", u"terabit", u"terabyte", u"petabyte"});
    add(u"duration", {u"nanosecond", u"microsecond", u"millisecond", u"second", u"minute", u"hour", u"day", u"week", u"month", u"year"});
    add(u"length", {u"millimeter", u"centimeter", u"meter", u"kilometer", u"inch", u"foot", u"yard", u"mile", u"mile-scandinavian"});
    add(u"mass", {u"gram", u"kilogram", u"ounce", u"pound", u"stone"});
    add(u"temperature", {u"celsius", u"fahrenheit"});
    add(u"volume", {u"milliliter", u"liter", u"fluid-ounce", u"gallon"});
    return types;
  }();
  const auto found = units->find(unit);
  if (found == units->end()) return std::nullopt;
  return std::u16string(found->second).append(u"-").append(unit);
}

/** The skeleton of a unit or of one per another (`kilometer-per-hour`), or nothing for an unknown one. */
std::optional<std::u16string> unitSkeleton(const std::u16string& unit) {
  if (const auto single = icuUnit(unit)) return u"measure-unit/" + *single;
  const size_t per = unit.find(u"-per-");
  if (per == std::u16string::npos) return std::nullopt;
  const auto numerator = icuUnit(std::u16string_view(unit).substr(0, per));
  const auto denominator = icuUnit(std::u16string_view(unit).substr(per + 5));
  if (!numerator || !denominator) return std::nullopt;
  return u"measure-unit/" + *numerator + u" per-measure-unit/" + *denominator;
}

/** 15.1.2 InitializeNumberFormat, as an ICU number skeleton. */
std::shared_ptr<NumberFormatData> createNumberFormat(vm::Runtime& runtime, const std::vector<std::u16string>& locales, const Options& options) {
  const auto requested = canonicalizeLocaleList(runtime, locales);
  if (requested == vm::ExecutionStatus::EXCEPTION) return nullptr;
  OptionReader reader(runtime, options);
  reader.string(u"localeMatcher", {u"lookup", u"best fit"});
  std::map<std::u16string, std::u16string> keywords;
  if (auto numbers = reader.extensionType(u"numberingSystem")) keywords.emplace(u"nu", std::move(*numbers));

  const std::u16string style = reader.string(u"style", {u"decimal", u"percent", u"currency", u"unit"}).value_or(u"decimal");
  auto currency = reader.string(u"currency");
  if (currency) {
    currency = upper(*currency);
    if (currency->size() != 3 || !std::all_of(currency->begin(), currency->end(), [](char16_t unit) { return unit >= u'A' && unit <= u'Z'; })) {
      reader.fail(u"currency");
    }
  }
  const std::u16string currencyDisplay = reader.string(u"currencyDisplay", {u"code", u"symbol", u"narrowSymbol", u"name"}).value_or(u"symbol");
  const std::u16string currencySign = reader.string(u"currencySign", {u"standard", u"accounting"}).value_or(u"standard");
  const auto unit = reader.string(u"unit");
  const auto measure = unit ? unitSkeleton(*unit) : std::nullopt;
  if (unit && !measure) reader.fail(u"unit");
  const std::u16string unitDisplay = reader.string(u"unitDisplay", {u"short", u"narrow", u"long"}).value_or(u"short");
  const std::u16string notation = reader.string(u"notation", {u"standard", u"scientific", u"engineering", u"compact"}).value_or(u"standard");
  const std::u16string compactDisplay = reader.string(u"compactDisplay", {u"short", u"long"}).value_or(u"short");
  const bool useGrouping = reader.boolean(u"useGrouping").value_or(true);
  const std::u16string signDisplay = reader.string(u"signDisplay", {u"auto", u"never", u"always", u"exceptZero", u"negative"}).value_or(u"auto");

  // 15.1.3 SetNumberFormatDigitOptions
  const int minimumInteger = reader.number(u"minimumIntegerDigits", 1, 21).value_or(1);
  const auto minimumSignificant = reader.number(u"minimumSignificantDigits", 1, 21);
  const auto maximumSignificant = reader.number(u"maximumSignificantDigits", minimumSignificant.value_or(1), 21);
  auto minimumFraction = reader.number(u"minimumFractionDigits", 0, 100);
  auto maximumFraction = reader.number(u"maximumFractionDigits", 0, 100);
  if (minimumFraction && maximumFraction && *minimumFraction > *maximumFraction) reader.fail(u"maximumFractionDigits");
  if (reader.failed()) return nullptr;
  // Intl.cpp has checked that a currency or unit style comes with its currency or unit.

  const ResolvedLocale locale = resolveLocale(*requested, keywords, {u"nu"}, supportsNumberKeyword);
  const std::string id = locale.icuId({u"nu"});
  auto data = std::make_shared<NumberFormatData>();
  Options& resolved = data->resolved;
  resolved.emplace(u"locale", locale.tag);
  resolved.emplace(u"numberingSystem", numberingSystem(id));
  resolved.emplace(u"style", style);

  std::u16string skeleton = u"rounding-mode-half-up";
  const auto add = [&](std::u16string_view stem) { skeleton.append(u" ").append(stem); };
  int defaultMinimum = 0;
  int defaultMaximum = 3;
  if (style == u"percent") {
    add(u"percent scale/100");
    defaultMaximum = 0;
  } else if (style == u"currency") {
    add(u"currency/" + *currency);
    if (currencyDisplay == u"code") add(u"unit-width-iso-code");
    if (currencyDisplay == u"narrowSymbol") add(u"unit-width-narrow");
    if (currencyDisplay == u"name") add(u"unit-width-full-name");
    if (notation == u"standard") {
      UErrorCode status = U_ZERO_ERROR;
      const int digits = ucurr_getDefaultFractionDigits(currency->c_str(), &status);
      defaultMinimum = defaultMaximum = U_SUCCESS(status) ? digits : 2;
    }
    resolved.emplace(u"currency", *currency);
    resolved.emplace(u"currencyDisplay", currencyDisplay);
    resolved.emplace(u"currencySign", currencySign);
  } else if (style == u"unit") {
    data->unit = true;
    add(*measure);
    add(unitDisplay == u"long" ? u"unit-width-full-name" : unitDisplay == u"narrow" ? u"unit-width-narrow" : u"unit-width-short");
    resolved.emplace(u"unit", *unit);
    resolved.emplace(u"unitDisplay", unitDisplay);
  }

  resolved.emplace(u"notation", notation);
  if (notation == u"compact") {
    add(compactDisplay == u"long" ? u"compact-long" : u"compact-short");
    resolved.emplace(u"compactDisplay", compactDisplay);
  } else if (notation != u"standard") {
    add(notation);
  }

  resolved.emplace(u"minimumIntegerDigits", static_cast<double>(minimumInteger));
  if (minimumInteger > 1) add(u"integer-width/+" + std::u16string(static_cast<size_t>(minimumInteger), u'0'));
  if (minimumSignificant || maximumSignificant) {
    const int minimum = minimumSignificant.value_or(1);
    const int maximum = maximumSignificant.value_or(21);
    add(std::u16string(static_cast<size_t>(minimum), u'@') + std::u16string(static_cast<size_t>(maximum - minimum), u'#'));
    resolved.emplace(u"minimumSignificantDigits", static_cast<double>(minimum));
    resolved.emplace(u"maximumSignificantDigits", static_cast<double>(maximum));
  } else if (minimumFraction || maximumFraction || notation != u"compact") {
    const int minimum = minimumFraction.value_or(std::min(defaultMinimum, maximumFraction.value_or(defaultMaximum)));
    const int maximum = maximumFraction.value_or(std::max(defaultMaximum, minimum));
    if (maximum == 0) add(u"precision-integer");
    else add(u"." + std::u16string(static_cast<size_t>(minimum), u'0') + std::u16string(static_cast<size_t>(maximum - minimum), u'#'));
    resolved.emplace(u"minimumFractionDigits", static_cast<double>(minimum));
    resolved.emplace(u"maximumFractionDigits", static_cast<double>(maximum));
  } else {
    // ICU's own rounding of a compact number: to two digits below 100 and to an integer above.
    resolved.emplace(u"minimumFractionDigits", 0.0);
    resolved.emplace(u"maximumFractionDigits", 0.0);
    resolved.emplace(u"minimumSignificantDigits", 1.0);
    resolved.emplace(u"maximumSignificantDigits", 2.0);
  }

  if (!useGrouping) add(u"group-off");
  resolved.emplace(u"useGrouping", useGrouping);
  const bool accounting = style == u"currency" && currencySign == u"accounting";
  const std::u16string unsignedSkeleton = skeleton + u" sign-never";
  const bool negativeOnly = signDisplay == u"negative";
  if (signDisplay == u"never") add(u"sign-never");
  else if (signDisplay == u"always") add(accounting ? u"sign-accounting-always" : u"sign-always");
  else if (signDisplay == u"exceptZero" || negativeOnly) add(accounting ? u"sign-accounting-except-zero" : u"sign-except-zero");
  else if (accounting) add(u"sign-accounting");
  resolved.emplace(u"signDisplay", signDisplay);

  UErrorCode status = U_ZERO_ERROR;
  bindIcu();
  const auto open = [&](const std::u16string& text) {
    return NumberFormatData::Formatter(unumf_openForSkeletonAndLocale(text.c_str(), static_cast<int32_t>(text.size()), id.c_str(), &status));
  };
  data->format = open(skeleton);
  if (negativeOnly) data->unsignedFormat = open(unsignedSkeleton);
  if (U_FAILURE(status)) {
    (void)runtime.raiseRangeError("Windows can't format numbers with these options.");
    return nullptr;
  }
  return data;
}

class NumberFormatWindows : public NumberFormat {
 public:
  explicit NumberFormatWindows(std::shared_ptr<NumberFormatData> data) : data(std::move(data)) {}
  const std::shared_ptr<NumberFormatData> data;

  std::u16string text(double number, UFieldPositionIterator* positions) const {
    UErrorCode status = U_ZERO_ERROR;
    const std::unique_ptr<UFormattedNumber, Closer<unumf_closeResult>> result(unumf_openResult(&status));
    // ICU writes the sign of a NaN, which JS doesn't have.
    const auto& format = data->unsignedFormat != nullptr && !(number < 0) ? data->unsignedFormat : data->format;
    unumf_formatDouble(format.get(), std::isnan(number) ? std::numeric_limits<double>::quiet_NaN() : number, result.get(), &status);
    if (positions != nullptr) unumf_resultGetAllFieldPositions(result.get(), positions, &status);
    if (U_FAILURE(status)) return {};
    return filled<char16_t>([&](char16_t* buffer, int32_t capacity, UErrorCode* error) { return unumf_resultToString(result.get(), buffer, capacity, error); });
  }

  const char16_t* partType(int32_t field, double number) const {
    switch (field) {
      case UNUM_INTEGER_FIELD: return std::isnan(number) ? u"nan" : std::isinf(number) ? u"infinity" : u"integer";
      case UNUM_FRACTION_FIELD: return u"fraction";
      case UNUM_DECIMAL_SEPARATOR_FIELD: return u"decimal";
      case UNUM_EXPONENT_SYMBOL_FIELD: return u"exponentSeparator";
      case UNUM_EXPONENT_SIGN_FIELD: return u"exponentMinusSign";
      case UNUM_EXPONENT_FIELD: return u"exponentInteger";
      case UNUM_GROUPING_SEPARATOR_FIELD: return u"group";
      case UNUM_CURRENCY_FIELD: return u"currency";
      case UNUM_PERCENT_FIELD: return data->unit ? u"unit" : u"percentSign";
      case UNUM_SIGN_FIELD: return !std::isnan(number) && std::signbit(number) ? u"minusSign" : u"plusSign";
      // UNUM_MEASURE_UNIT_FIELD and UNUM_COMPACT_FIELD, which <icu.h> declares for Windows 11 only.
      case 11: return u"unit";
      case 12: return u"compact";
      default: return u"literal";
    }
  }
};

/** 22.1.3.26 and .27 of ECMA-262 as 402 has them: some languages have case rules of their own. */
template <typename Convert>
vm::CallResult<std::u16string> convertCase(vm::Runtime& runtime, const std::vector<std::u16string>& locales, const std::u16string& text, Convert convert) {
  const auto requested = canonicalizeLocaleList(runtime, locales);
  if (requested == vm::ExecutionStatus::EXCEPTION) return vm::ExecutionStatus::EXCEPTION;
  const std::string locale = icuLocale(requested->empty() ? defaultLocale() : bestAvailableLocale(requested->front()).value_or(u"und"));
  return filled<char16_t>([&](char16_t* buffer, int32_t capacity, UErrorCode* status) {
    return convert(buffer, capacity, text.c_str(), static_cast<int32_t>(text.size()), locale.c_str(), status);
  });
}

} // namespace

// ---------------------------------------------------------------------------- What Hermes calls

vm::CallResult<std::vector<std::u16string>> getCanonicalLocales(vm::Runtime& runtime, const std::vector<std::u16string>& locales) {
  return canonicalizeLocaleList(runtime, locales);
}

vm::CallResult<std::u16string> toLocaleLowerCase(vm::Runtime& runtime, const std::vector<std::u16string>& locales, const std::u16string& str) {
  return convertCase(runtime, locales, str, u_strToLower);
}

vm::CallResult<std::u16string> toLocaleUpperCase(vm::Runtime& runtime, const std::vector<std::u16string>& locales, const std::u16string& str) {
  return convertCase(runtime, locales, str, u_strToUpper);
}

Collator::Collator() = default;
Collator::~Collator() = default;

vm::CallResult<std::vector<std::u16string>> Collator::supportedLocalesOf(vm::Runtime& runtime, const std::vector<std::u16string>& locales,
                                                                         const Options& options) noexcept {
  return supportedLocales(runtime, locales, options);
}

vm::CallResult<std::unique_ptr<Collator>> Collator::create(vm::Runtime& runtime, const std::vector<std::u16string>& locales, const Options& options) noexcept {
  auto data = reuse<CollatorData>(reuseKey(locales, options), [&] { return createCollator(runtime, locales, options); });
  if (data == nullptr) return vm::ExecutionStatus::EXCEPTION;
  return std::unique_ptr<Collator>(std::make_unique<CollatorWindows>(std::move(data)));
}

Options Collator::resolvedOptions() noexcept {
  return static_cast<CollatorWindows*>(this)->data->resolved;
}

double Collator::compare(const std::u16string& x, const std::u16string& y) noexcept {
  return ucol_strcoll(static_cast<CollatorWindows*>(this)->data->collator.get(), x.c_str(), static_cast<int32_t>(x.size()), y.c_str(),
                      static_cast<int32_t>(y.size()));
}

DateTimeFormat::DateTimeFormat() = default;
DateTimeFormat::~DateTimeFormat() = default;

vm::CallResult<std::vector<std::u16string>> DateTimeFormat::supportedLocalesOf(vm::Runtime& runtime, const std::vector<std::u16string>& locales,
                                                                               const Options& options) noexcept {
  return supportedLocales(runtime, locales, options);
}

vm::CallResult<std::unique_ptr<DateTimeFormat>> DateTimeFormat::create(vm::Runtime& runtime, const std::vector<std::u16string>& locales,
                                                                       const Options& options) noexcept {
  const WindowsTimeZone timeZone = WindowsTimeZone::current();
  auto data = reuse<DateTimeFormatData>(reuseKey(locales, options) + u"\n" + timeZone.key(),
                                        [&] { return createDateTimeFormat(runtime, locales, options, timeZone); });
  if (data == nullptr) return vm::ExecutionStatus::EXCEPTION;
  return std::unique_ptr<DateTimeFormat>(std::make_unique<DateTimeFormatWindows>(std::move(data)));
}

Options DateTimeFormat::resolvedOptions() noexcept {
  return static_cast<DateTimeFormatWindows*>(this)->data->resolved;
}

std::u16string DateTimeFormat::format(double jsTimeValue) noexcept {
  return static_cast<DateTimeFormatWindows*>(this)->text(jsTimeValue, nullptr);
}

std::vector<Part> DateTimeFormat::formatToParts(double jsTimeValue) noexcept {
  UErrorCode status = U_ZERO_ERROR;
  const FieldPositions positions(ufieldpositer_open(&status));
  const std::u16string text = static_cast<DateTimeFormatWindows*>(this)->text(jsTimeValue, positions.get());
  return partsOf(text, regionsOf(positions.get(), datePartType));
}

NumberFormat::NumberFormat() = default;
NumberFormat::~NumberFormat() = default;

vm::CallResult<std::vector<std::u16string>> NumberFormat::supportedLocalesOf(vm::Runtime& runtime, const std::vector<std::u16string>& locales,
                                                                             const Options& options) noexcept {
  return supportedLocales(runtime, locales, options);
}

vm::CallResult<std::unique_ptr<NumberFormat>> NumberFormat::create(vm::Runtime& runtime, const std::vector<std::u16string>& locales,
                                                                   const Options& options) noexcept {
  auto data = reuse<NumberFormatData>(reuseKey(locales, options), [&] { return createNumberFormat(runtime, locales, options); });
  if (data == nullptr) return vm::ExecutionStatus::EXCEPTION;
  return std::unique_ptr<NumberFormat>(std::make_unique<NumberFormatWindows>(std::move(data)));
}

Options NumberFormat::resolvedOptions() noexcept {
  return static_cast<NumberFormatWindows*>(this)->data->resolved;
}

std::u16string NumberFormat::format(double number) noexcept {
  return static_cast<NumberFormatWindows*>(this)->text(number, nullptr);
}

std::vector<Part> NumberFormat::formatToParts(double number) noexcept {
  UErrorCode status = U_ZERO_ERROR;
  const FieldPositions positions(ufieldpositer_open(&status));
  const auto* format = static_cast<NumberFormatWindows*>(this);
  const std::u16string text = format->text(number, positions.get());
  return partsOf(text, regionsOf(positions.get(), [&](int32_t field) { return format->partType(field, number); }));
}

} // namespace platform_intl
} // namespace hermes
