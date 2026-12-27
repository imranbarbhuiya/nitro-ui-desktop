#include "NativeElement.hpp"
#include <NitroModules/ArrayBuffer.hpp>
#include <NitroUIRenderer/HybridFonts.hpp>
#include <NitroUIRenderer/HybridLabel.hpp>
#include <algorithm>
#include <appmodel.h>
#include <cwchar>
#include <dwrite_3.h>
#include <filesystem>
#include <fstream>
#include <map>
#include <memory>
#include <stdexcept>
#include <vector>
#include <winrt/Windows.Storage.h>

#pragma comment(lib, "dwrite.lib")

namespace margelo::nitro::renderer {

namespace {

std::filesystem::path executableDirectory() {
  std::wstring path(MAX_PATH, L'\0');
  for (;;) {
    const DWORD length = GetModuleFileNameW(nullptr, path.data(), static_cast<DWORD>(path.size()));
    if (length < path.size()) {
      path.resize(length);
      break;
    }
    path.resize(path.size() * 2);
  }
  return std::filesystem::path(path).parent_path();
}

/**
 The package's LocalState folder, which XAML names `ms-appdata:///local/`, when the process has package identity (an
 installed MSIX, whose own folder is read-only). Empty for an unpackaged app.
 */
const std::filesystem::path& localStateFolder() {
  static const std::filesystem::path folder = [] {
    UINT32 length = 0;
    if (GetCurrentPackageFullName(&length, nullptr) == APPMODEL_ERROR_NO_PACKAGE) {
      return std::filesystem::path();
    }
    try {
      return std::filesystem::path(std::wstring(winrt::Windows::Storage::ApplicationData::Current().LocalFolder().Path()));
    } catch (const winrt::hresult_error&) {
      return std::filesystem::path();
    }
  }();
  return folder;
}

/** The URI XAML loads a font file by: under LocalState, `ms-appdata:///local/...`; else under the app, `ms-appx:///...`. */
std::wstring fileUri(const std::filesystem::path& path) {
  const auto absolute = std::filesystem::absolute(path);
  if (!localStateFolder().empty()) {
    const auto relative = absolute.lexically_relative(localStateFolder());
    if (!relative.empty() && *relative.begin() != L"..") {
      return L"ms-appdata:///local/" + relative.generic_wstring();
    }
  }
  return L"ms-appx:///" + absolute.lexically_relative(executableDirectory()).generic_wstring();
}

/** Registered fonts by name, and the faces already read, by file. */
std::map<std::string, std::filesystem::path>& registered() {
  static std::map<std::string, std::filesystem::path> fonts;
  return fonts;
}
std::map<std::filesystem::path, HybridFonts::Face>& faces() {
  static std::map<std::filesystem::path, HybridFonts::Face> cache;
  return cache;
}

/** The labels that show the system font until their expected font is settled, by font. */
std::map<std::string, std::vector<std::weak_ptr<HybridLabel>>>& waiting() {
  static std::map<std::string, std::vector<std::weak_ptr<HybridLabel>>> labels;
  return labels;
}
/** Why an expected font never came. */
std::map<std::string, std::string>& rejected() {
  static std::map<std::string, std::string> reasons;
  return reasons;
}

void settle(const std::string& name) {
  const auto labels = waiting().extract(name);
  if (labels.empty()) {
    return;
  }
  for (const auto& weak : labels.mapped()) {
    if (auto label = weak.lock()) {
      label->fontSettled();
    }
  }
}

std::wstring firstString(IDWriteLocalizedStrings* strings) {
  if (strings == nullptr || strings->GetCount() == 0) {
    return {};
  }
  UINT32 index = 0;
  BOOL exists = FALSE;
  if (FAILED(strings->FindLocaleName(L"en-us", &index, &exists)) || !exists) {
    index = 0;
  }
  UINT32 length = 0;
  winrt::check_hresult(strings->GetStringLength(index, &length));
  std::wstring value(length + 1, L'\0');
  winrt::check_hresult(strings->GetString(index, value.data(), length + 1));
  value.resize(length);
  return value;
}

/**
 Reads the first face of the font file at `path` with DirectWrite: its weight-stretch-style family name, which XAML
 matches, and its weight and style, which select that face. Throws if the file is not a font.
 */
HybridFonts::Face readFace(const std::filesystem::path& path) {
  if (auto cached = faces().find(path); cached != faces().end()) {
    return cached->second;
  }
  winrt::com_ptr<IDWriteFactory5> factory;
  winrt::check_hresult(DWriteCreateFactory(DWRITE_FACTORY_TYPE_SHARED, __uuidof(IDWriteFactory5), reinterpret_cast<IUnknown**>(factory.put())));
  winrt::com_ptr<IDWriteFontSetBuilder1> builder;
  winrt::check_hresult(factory->CreateFontSetBuilder(builder.put()));
  winrt::com_ptr<IDWriteFontFile> file;
  winrt::check_hresult(factory->CreateFontFileReference(path.c_str(), nullptr, file.put()));
  BOOL supported = FALSE;
  DWRITE_FONT_FILE_TYPE fileType{};
  DWRITE_FONT_FACE_TYPE faceType{};
  UINT32 faceCount = 0;
  if (FAILED(file->Analyze(&supported, &fileType, &faceType, &faceCount)) || !supported || faceCount == 0) {
    throw std::invalid_argument("Not a TrueType or OpenType font.");
  }
  winrt::check_hresult(builder->AddFontFile(file.get()));
  winrt::com_ptr<IDWriteFontSet> set;
  winrt::check_hresult(builder->CreateFontSet(set.put()));
  if (set->GetFontCount() == 0) {
    throw std::invalid_argument("Not a TrueType or OpenType font.");
  }
  const auto property = [&](DWRITE_FONT_PROPERTY_ID id) {
    winrt::com_ptr<IDWriteLocalizedStrings> strings;
    BOOL exists = FALSE;
    if (FAILED(set->GetPropertyValues(0, id, &exists, strings.put())) || !exists) {
      return std::wstring();
    }
    return firstString(strings.get());
  };
  HybridFonts::Face face;
  std::wstring family = property(DWRITE_FONT_PROPERTY_ID_WEIGHT_STRETCH_STYLE_FAMILY_NAME);
  if (family.empty()) {
    family = property(DWRITE_FONT_PROPERTY_ID_TYPOGRAPHIC_FAMILY_NAME);
  }
  if (family.empty()) {
    throw std::invalid_argument("it has no family name.");
  }
  // XAML reads the FontFamily source as a comma-separated list of `file#family` entries, without escapes: a family name
  // with a comma would add a source (another file), and one with `#` would change which family the file gives.
  if (family.find_first_of(L",#\"") != std::wstring::npos ||
      std::any_of(family.begin(), family.end(), [](wchar_t character) { return character < 0x20 || character == 0x7f; })) {
    throw std::invalid_argument("its family name has a comma, a #, a \" or a control character, which XAML cannot load it by.");
  }
  if (const auto weight = property(DWRITE_FONT_PROPERTY_ID_WEIGHT); !weight.empty()) {
    face.weight = static_cast<uint16_t>(std::clamp(std::wcstol(weight.c_str(), nullptr, 10), 1L, 999L));
  }
  if (const auto style = property(DWRITE_FONT_PROPERTY_ID_STYLE); !style.empty()) {
    face.italic = std::wcstol(style.c_str(), nullptr, 10) != DWRITE_FONT_STYLE_NORMAL;
  }
  // XAML loads a font file from an app URI, with the family to use after the `#`.
  face.family = fileUri(path) + L"#" + family;
  faces()[path] = face;
  return face;
}

/** A short stable name for font bytes, so registering the same font again reuses its file. */
std::wstring digest(const uint8_t* data, size_t size) {
  uint64_t hash = 1469598103934665603ULL;
  for (size_t index = 0; index < size; ++index) {
    hash = (hash ^ data[index]) * 1099511628211ULL;
  }
  wchar_t text[17];
  swprintf(text, 17, L"%016llx", static_cast<unsigned long long>(hash));
  return text;
}

} // namespace

std::filesystem::path HybridFonts::registeredFontsDirectory() {
  return (localStateFolder().empty() ? executableDirectory() : localStateFolder()) / L"registered-fonts";
}

void HybridFonts::registerFont(const std::string& name, const ArrayBuffer& data) {
  const auto* bytes = data.data();
  const size_t size = data.size();
  if (bytes == nullptr || size < 12) {
    throw std::invalid_argument("Fonts.registerFont(\"" + name + "\"): the data is not a TrueType or OpenType font.");
  }
  // XAML loads font files only from app URIs: keep a copy, named by its contents, under the executable's folder
  // (ms-appx:///) or, in an installed MSIX, whose folder is read-only, under the package's LocalState (ms-appdata:///).
  std::error_code error;
  const auto directory = registeredFontsDirectory();
  std::filesystem::create_directories(directory, error);
  if (error) {
    throw std::runtime_error("Fonts.registerFont(\"" + name + "\"): cannot create " + directory.string() + ": " + error.message());
  }
  const bool cff = bytes[0] == 'O' && bytes[1] == 'T' && bytes[2] == 'T' && bytes[3] == 'O';
  const auto path = directory / (digest(bytes, size) + (cff ? L".otf" : L".ttf"));
  if (!std::filesystem::exists(path) || std::filesystem::file_size(path, error) != size) {
    std::ofstream file(path, std::ios::binary | std::ios::trunc);
    file.write(reinterpret_cast<const char*>(bytes), static_cast<std::streamsize>(size));
    if (!file) {
      throw std::runtime_error("Fonts.registerFont(\"" + name + "\"): cannot write " + path.string());
    }
  }
  try {
    readFace(path);
  } catch (const std::invalid_argument& invalid) {
    std::filesystem::remove(path, error);
    throw std::invalid_argument("Fonts.registerFont(\"" + name + "\"): " + invalid.what());
  } catch (const winrt::hresult_error&) {
    // Not a font: its copy does not stay behind.
    std::filesystem::remove(path, error);
    throw std::invalid_argument("Fonts.registerFont(\"" + name + "\"): the data is not a TrueType or OpenType font.");
  }
  registered()[name] = path;
  rejected().erase(name);
  settle(name);
}

bool HybridFonts::hasFont(const std::string& name) {
  try {
    resolve(name);
    return true;
  } catch (const std::invalid_argument&) {
    return false;
  }
}

void HybridFonts::expectFont(const std::string& name) {
  rejected().erase(name);
  waiting().try_emplace(name);
}

void HybridFonts::rejectFont(const std::string& name, const std::string& reason) {
  rejected()[name] = reason;
  settle(name);
}

std::optional<HybridFonts::Face> HybridFonts::resolveFor(const std::string& name, const std::shared_ptr<HybridLabel>& label) {
  if (!registered().contains(name)) {
    if (const auto reason = rejected().find(name); reason != rejected().end()) {
      throw std::runtime_error(reason->second);
    }
    if (const auto labels = waiting().find(name); labels != waiting().end()) {
      std::erase_if(labels->second, [&label](const auto& weak) { return weak.expired() || weak.lock() == label; });
      labels->second.push_back(label);
      return std::nullopt;
    }
  }
  return resolve(name);
}

HybridFonts::Face HybridFonts::resolve(const std::string& name) {
  if (auto font = registered().find(name); font != registered().end()) {
    return readFace(font->second);
  }
  // A font name, not a path: it must not reach outside assets/ (`..\x`, `C:\x`), and a UNC name (`\\host\x`) must not
  // reach the network. Refused before anything touches the file system.
  // Nor a comma or `#`: the path goes into the FontFamily source, where they separate sources and name the family.
  if (name.empty() || name == "." || name == ".." || name.find_first_of(std::string("/\\:,#\0", 6)) != std::string::npos) {
    throw std::invalid_argument("\"" + name + "\" is not a font name: a font name has no path separators, drive, comma or #.");
  }
  const auto dataset = executableDirectory() / L"assets" / (std::filesystem::u8path(name).native() + L".dataset");
  for (const wchar_t* file : {L"font.ttf", L"font.otf"}) {
    // The error_code overload: a name too long for a path is a font that does not exist, not a filesystem_error.
    std::error_code unreadable;
    if (std::filesystem::exists(dataset / file, unreadable)) {
      try {
        return readFace(dataset / file);
      } catch (const std::invalid_argument& invalid) {
        throw std::invalid_argument("The font \"" + name + "\" cannot be used: " + invalid.what());
      } catch (const winrt::hresult_error& error) {
        throw std::invalid_argument("The font \"" + name + "\" cannot be read: " + winrt::to_string(error.message()));
      }
    }
  }
  throw std::invalid_argument("No font named \"" + name + "\": import a .ttf or .otf file, or register it with Fonts.registerFont.");
}

} // namespace margelo::nitro::renderer
