#include "WinUI.hpp"
#include "ImagePixels.hpp"
#include <NitroDesktop/HybridDesktopClipboard.hpp>
#include <NitroUIRenderer/HybridImage.hpp>
#include <ShlObj.h>
#include <algorithm>
#include <charconv>
#include <cstring>
#include <filesystem>
#include <stdexcept>
#include <string_view>
#include <type_traits>

namespace margelo::nitro::desktop {

namespace {

namespace images = renderer::images;

// GlobalSize includes allocator padding. Bound even a malformed clipboard with no terminator, and the number of
// individual strings a list of very short file names can turn into.
constexpr size_t kMaxTextBytes = 64 * 1024 * 1024;
constexpr size_t kMaxFiles = 65536;

[[noreturn]] void failed(const char* operation) {
  const auto code = GetLastError();
  throw std::runtime_error(std::string("DesktopClipboard: ") + operation + " failed (Windows error " + std::to_string(code) + ").");
}

UINT registeredFormat(const wchar_t* name) {
  const auto format = RegisterClipboardFormatW(name);
  if (!format) {
    failed("RegisterClipboardFormat");
  }
  return format;
}

struct ClipboardScope {
  explicit ClipboardScope(HWND owner = nullptr) {
    // Clipboard history and other readers can briefly own it immediately after a write. Never wait indefinitely
    // on the UI thread, and propagate unrelated failures immediately.
    for (DWORD delay = 1; !OpenClipboard(owner); delay *= 2) {
      if (GetLastError() != ERROR_ACCESS_DENIED || delay > 8) failed("OpenClipboard");
      Sleep(delay);
    }
  }
  ~ClipboardScope() { CloseClipboard(); }
  ClipboardScope(const ClipboardScope&) = delete;
  ClipboardScope& operator=(const ClipboardScope&) = delete;
};

struct LockedBlock {
  explicit LockedBlock(HGLOBAL handle) : handle(handle), bytes(static_cast<uint8_t*>(GlobalLock(handle))) {
    if (!bytes) {
      failed("GlobalLock");
    }
  }
  ~LockedBlock() { GlobalUnlock(handle); }
  LockedBlock(const LockedBlock&) = delete;
  LockedBlock& operator=(const LockedBlock&) = delete;

  HGLOBAL handle;
  uint8_t* bytes;
};

// A read never holds the clipboard during image decoding, UTF conversion or parsing. Only formats backed by
// HGLOBAL come through here. The optional prefix reserves space for a BMP file header before a packed DIB.
std::vector<uint8_t> readData(UINT format, size_t limit = kMaxTextBytes, size_t prefix = 0) {
  ClipboardScope clipboard;
  if (!IsClipboardFormatAvailable(format)) {
    return {};
  }
  auto handle = static_cast<HGLOBAL>(GetClipboardData(format));
  if (!handle) {
    return {};
  }
  const size_t size = GlobalSize(handle);
  if (size == 0 || prefix > limit || size > limit - prefix) {
    return {};
  }
  LockedBlock data(handle);
  std::vector<uint8_t> result(prefix + size);
  std::memcpy(result.data() + prefix, data.bytes, size);
  return result;
}

// Allocate and fill all formats before emptying the clipboard. The system takes ownership of each block only
// when SetClipboardData succeeds. Zero the allocation, including any padding Windows makes visible to other apps.
struct Payload {
  UINT format = 0;
  std::unique_ptr<std::remove_pointer_t<HGLOBAL>, decltype(&GlobalFree)> memory{nullptr, GlobalFree};

  Payload() = default;
  Payload(UINT format, size_t size, auto fill) : format(format) {
    memory.reset(GlobalAlloc(GMEM_MOVEABLE | GMEM_ZEROINIT, size));
    if (!memory) {
      failed("GlobalAlloc");
    }
    LockedBlock block(memory.get());
    fill(block.bytes);
  }

  void publish() {
    if (memory) {
      if (!SetClipboardData(format, memory.get())) {
        failed("SetClipboardData");
      }
      memory.release();
    }
  }
};

void replace(Payload primary = {}, Payload fallback = {}) {
  // EmptyClipboard needs a window as owner for subsequent writes, even before the app has a root window. The
  // message-only window can go once the clipboard closes because every format is rendered up front.
  std::unique_ptr<std::remove_pointer_t<HWND>, decltype(&DestroyWindow)> owner(
      CreateWindowExW(0, L"STATIC", L"", 0, 0, 0, 0, 0, HWND_MESSAGE, nullptr, GetModuleHandleW(nullptr), nullptr), DestroyWindow);
  if (!owner) {
    failed("creating the clipboard owner");
  }
  ClipboardScope clipboard(owner.get());
  if (!EmptyClipboard()) {
    failed("EmptyClipboard");
  }
  primary.publish();
  fallback.publish();
}

void checkString(const std::string& text) {
  if (text.size() >= kMaxTextBytes || text.find('\0') != std::string::npos) {
    throw std::invalid_argument("DesktopClipboard: strings must be under 64 MiB and cannot contain NUL.");
  }
}

Payload plainText(const std::string& text) {
  checkString(text);
  const auto wide = winrt::to_hstring(text);
  const size_t size = (wide.size() + 1) * sizeof(wchar_t);
  if (size > kMaxTextBytes) {
    throw std::invalid_argument("DesktopClipboard: the Unicode text exceeds 64 MiB.");
  }
  return Payload(CF_UNICODETEXT, size, [&](uint8_t* bytes) { std::memcpy(bytes, wide.c_str(), size); });
}

// CF_HTML offsets count bytes from the very first byte of the header. Fixed-width decimal fields keep the
// positions unchanged when filled in. The HTML fragment is already UTF-8, including any non-ASCII characters.
Payload htmlData(const std::string& html) {
  checkString(html);
  std::string header = "Version:1.0\r\nStartHTML:0000000000\r\nEndHTML:0000000000\r\nStartFragment:0000000000\r\nEndFragment:0000000000\r\n";
  constexpr std::string_view before = "<html><body><!--StartFragment-->";
  constexpr std::string_view after = "<!--EndFragment--></body></html>";
  const size_t start = header.size() + before.size();
  const size_t end = start + html.size();
  const size_t total = end + after.size();
  if (total >= kMaxTextBytes) {
    throw std::invalid_argument("DesktopClipboard: the HTML with its header exceeds 64 MiB.");
  }
  const auto offset = [&](std::string_view field, size_t value) {
    const auto digits = std::to_string(value);
    header.replace(header.find(field) + field.size() + 10 - digits.size(), digits.size(), digits);
  };
  offset("StartHTML:", header.size());
  offset("EndHTML:", total);
  offset("StartFragment:", start);
  offset("EndFragment:", end);
  return Payload(registeredFormat(L"HTML Format"), total + 1, [&](uint8_t* bytes) {
    std::memcpy(bytes, header.data(), header.size());
    std::memcpy(bytes + header.size(), before.data(), before.size());
    std::memcpy(bytes + start, html.data(), html.size());
    std::memcpy(bytes + end, after.data(), after.size());
  });
}

std::optional<std::string> htmlFragment(std::string_view data) {
  data = data.substr(0, data.find('\0'));
  auto header = data.substr(0, data.find('<'));
  std::optional<size_t> start;
  std::optional<size_t> end;
  while (!header.empty() && (!start || !end)) {
    auto line = header.substr(0, header.find_first_of("\r\n"));
    header.remove_prefix(line.size());
    if (!header.empty()) {
      header.remove_prefix(1);
    }
    const auto colon = line.find(':');
    const auto key = line.substr(0, colon);
    if (colon == line.npos || (key != "StartFragment" && key != "EndFragment")) {
      continue;
    }
    line.remove_prefix(colon + 1);
    while (!line.empty() && (line.front() == ' ' || line.front() == '\t')) {
      line.remove_prefix(1);
    }
    size_t value = 0;
    const auto parsed = std::from_chars(line.data(), line.data() + line.size(), value);
    if (parsed.ec != std::errc{} || parsed.ptr != line.data() + line.size()) {
      return std::nullopt;
    }
    (key == "StartFragment" ? start : end) = value;
  }
  if (!start || !end || *start > *end || *end > data.size() || *start < static_cast<size_t>(header.data() - data.data())) {
    return std::nullopt;
  }
  const auto fragment = data.substr(*start, *end - *start);
  if (!fragment.empty() && !MultiByteToWideChar(CP_UTF8, MB_ERR_INVALID_CHARS, fragment.data(), static_cast<int>(fragment.size()), nullptr, 0)) {
    return std::nullopt;
  }
  return std::string(fragment);
}

// Windows can synthesize CF_BITMAP and CF_DIB from CF_DIBV5. Provide a top-down DIB with explicit alpha masks for
// native apps that do not read PNG. WIC expects straight BGRA in a V5 bitmap, the renderer stores premultiplied BGRA.
Payload bitmapData(const images::Pixels& pixels) {
  BITMAPV5HEADER info{};
  info.bV5Size = sizeof(info);
  info.bV5Width = static_cast<LONG>(pixels.width);
  info.bV5Height = -static_cast<LONG>(pixels.height);
  info.bV5Planes = 1;
  info.bV5BitCount = 32;
  info.bV5Compression = BI_BITFIELDS;
  info.bV5SizeImage = static_cast<DWORD>(pixels.data.size());
  info.bV5RedMask = 0x00ff0000;
  info.bV5GreenMask = 0x0000ff00;
  info.bV5BlueMask = 0x000000ff;
  info.bV5AlphaMask = 0xff000000;
  info.bV5CSType = LCS_sRGB;
  info.bV5Intent = LCS_GM_IMAGES;
  return Payload(CF_DIBV5, sizeof(info) + pixels.data.size(), [&](uint8_t* bytes) {
    std::memcpy(bytes, &info, sizeof(info));
    bytes += sizeof(info);
    std::memcpy(bytes, pixels.data.data(), pixels.data.size());
    for (size_t i = 0; i < pixels.data.size(); i += 4) {
      const int alpha = bytes[i + 3];
      if (alpha > 0 && alpha < 255) {
        for (size_t channel = i; channel < i + 3; ++channel) {
          bytes[channel] = static_cast<uint8_t>(std::min(255, (bytes[channel] * 255 + alpha / 2) / alpha));
        }
      }
    }
  });
}

// Add the missing BMP file header to a packed DIB so it goes through the renderer's bounded WIC decoder too.
// A 40-byte header has external bit masks. V4/V5 include their masks in the header itself.
bool prependBitmapHeader(std::vector<uint8_t>& bytes) {
  BITMAPFILEHEADER file{};
  BITMAPINFOHEADER info{};
  if (bytes.size() < sizeof(file) + sizeof(info)) {
    return false;
  }
  std::memcpy(&info, bytes.data() + sizeof(file), sizeof(info));
  if ((info.biSize != sizeof(info) && info.biSize != sizeof(BITMAPV4HEADER) && info.biSize != sizeof(BITMAPV5HEADER)) ||
      (info.biCompression != BI_RGB && info.biCompression != BI_BITFIELDS) || info.biPlanes != 1 || info.biBitCount == 0 || info.biBitCount > 32 ||
      info.biWidth <= 0 || info.biWidth > static_cast<LONG>(images::kMaxSide) || info.biHeight == 0 ||
      info.biHeight < -static_cast<LONG>(images::kMaxSide) || info.biHeight > static_cast<LONG>(images::kMaxSide)) {
    return false;
  }
  if (info.biSize == sizeof(BITMAPV5HEADER)) {
    BITMAPV5HEADER v5{};
    if (bytes.size() < sizeof(file) + sizeof(v5)) {
      return false;
    }
    std::memcpy(&v5, bytes.data() + sizeof(file), sizeof(v5));
    // A clipboard bitmap must not direct the decoder to a color profile on disk or on a network share.
    if (v5.bV5CSType == PROFILE_LINKED) {
      return false;
    }
  }
  const size_t masks = info.biSize == sizeof(info) && info.biCompression == BI_BITFIELDS ? 3 * sizeof(DWORD) : 0;
  const size_t colors = info.biClrUsed ? info.biClrUsed : (info.biBitCount <= 8 ? 1u << info.biBitCount : 0);
  const size_t offset = sizeof(file) + info.biSize + masks + colors * sizeof(RGBQUAD);
  const size_t stride = ((static_cast<size_t>(info.biWidth) * info.biBitCount + 31) / 32) * 4;
  const size_t rows = static_cast<size_t>(info.biHeight < 0 ? -info.biHeight : info.biHeight);
  if (offset >= bytes.size() || rows * stride > bytes.size() - offset) {
    return false;
  }
  file.bfType = 0x4d42;
  file.bfSize = static_cast<DWORD>(bytes.size());
  file.bfOffBits = static_cast<DWORD>(offset);
  std::memcpy(bytes.data(), &file, sizeof(file));
  return true;
}

} // namespace

HybridDesktopClipboard::HybridDesktopClipboard(const std::optional<std::string>& pasteboardName) {
  if (pasteboardName && !pasteboardName->empty()) {
    throw std::invalid_argument("DesktopClipboard: Windows has no named pasteboards. Omit the name to use the system clipboard.");
  }
}

double HybridDesktopClipboard::getChangeCount() {
  return GetClipboardSequenceNumber();
}

std::optional<std::string> HybridDesktopClipboard::getText() {
  const auto bytes = readData(CF_UNICODETEXT);
  if (bytes.size() < sizeof(wchar_t)) {
    return std::nullopt;
  }
  std::wstring text(bytes.size() / sizeof(wchar_t), L'\0');
  std::memcpy(text.data(), bytes.data(), text.size() * sizeof(wchar_t));
  const auto end = text.find(L'\0');
  if (end == text.npos) {
    return std::nullopt;
  }
  return winrt::to_string(std::wstring_view(text).substr(0, end));
}

void HybridDesktopClipboard::setText(const std::string& text) {
  replace(plainText(text));
}

std::optional<std::string> HybridDesktopClipboard::getHtml() {
  const auto bytes = readData(registeredFormat(L"HTML Format"));
  if (bytes.empty()) {
    return std::nullopt;
  }
  return htmlFragment({reinterpret_cast<const char*>(bytes.data()), bytes.size()});
}

void HybridDesktopClipboard::setHtml(const std::string& html, const std::optional<std::string>& fallbackText) {
  replace(htmlData(html), fallbackText ? plainText(*fallbackText) : Payload{});
}

std::optional<std::shared_ptr<renderer::HybridImageSpec>> HybridDesktopClipboard::getImage() {
  const UINT png = registeredFormat(L"PNG");
  for (UINT format : {png, UINT(CF_DIBV5), UINT(CF_DIB)}) {
    auto bytes = readData(format, images::kMaxEncodedBytes, format == png ? 0 : sizeof(BITMAPFILEHEADER));
    if (bytes.empty() || (format != png && !prependBitmapHeader(bytes))) {
      continue;
    }
    try {
      auto bitmap = images::decode(bytes.data(), bytes.size(), std::nullopt, 1, images::Origin::Data, images::generation());
      return std::make_shared<renderer::HybridImage>(std::move(bitmap.pixels), bitmap.scale);
    } catch (const std::invalid_argument&) {
      // A malformed PNG may still have a good alternative bitmap, or vice versa.
    }
  }
  return std::nullopt;
}

void HybridDesktopClipboard::setImage(const std::shared_ptr<renderer::HybridImageSpec>& image) {
  const auto& pixels = *renderer::HybridImage::from(image)->pixels();
  const auto png = images::encode(pixels, renderer::ImageFormat::PNG, 100);
  replace(Payload(registeredFormat(L"PNG"), png.size(), [&](uint8_t* bytes) { std::memcpy(bytes, png.data(), png.size()); }), bitmapData(pixels));
}

std::vector<std::string> HybridDesktopClipboard::getFiles() {
  const auto bytes = readData(CF_HDROP);
  DROPFILES drop{};
  if (bytes.size() < sizeof(drop)) {
    return {};
  }
  std::memcpy(&drop, bytes.data(), sizeof(drop));
  if (drop.pFiles < sizeof(drop) || drop.pFiles >= bytes.size()) {
    return {};
  }
  const auto* data = bytes.data() + drop.pFiles;
  const size_t size = bytes.size() - drop.pFiles;
  std::wstring names;
  if (drop.fWide) {
    names.resize(size / sizeof(wchar_t));
    std::memcpy(names.data(), data, names.size() * sizeof(wchar_t));
  } else {
    // Legacy CF_HDROP lists use the system ANSI code page. Convert the entire bounded list, separators included.
    names.resize(size);
    const int count = MultiByteToWideChar(CP_ACP, 0, reinterpret_cast<const char*>(data), static_cast<int>(size), names.data(), static_cast<int>(size));
    if (!count) {
      return {};
    }
    names.resize(count);
  }

  std::vector<std::string> files;
  std::wstring_view list(names);
  while (!list.empty() && list.front() != L'\0') {
    const auto end = list.find(L'\0');
    if (end == list.npos || files.size() >= kMaxFiles) {
      return {};
    }
    files.push_back(winrt::to_string(list.substr(0, end)));
    list.remove_prefix(end + 1);
  }
  // Every path has a terminator, then one more NUL ends the list.
  if (list.empty()) {
    return {};
  }
  return files;
}

void HybridDesktopClipboard::setFiles(const std::vector<std::string>& paths) {
  if (paths.empty()) {
    clear();
    return;
  }
  if (paths.size() > kMaxFiles) {
    throw std::invalid_argument("DesktopClipboard: too many files.");
  }
  DROPFILES drop{};
  drop.pFiles = sizeof(drop);
  drop.fWide = TRUE;
  std::wstring names;
  for (const auto& path : paths) {
    checkString(path);
    auto file = std::filesystem::path(winrt::to_hstring(path).c_str());
    if (!file.is_absolute()) {
      throw std::invalid_argument("DesktopClipboard.setFiles requires absolute paths.");
    }
    const auto& name = file.make_preferred().native();
    if (sizeof(drop) + (names.size() + name.size() + 2) * sizeof(wchar_t) > kMaxTextBytes) {
      throw std::invalid_argument("DesktopClipboard: the file list exceeds 64 MiB.");
    }
    names.append(name.c_str(), name.size());
    names.push_back(L'\0');
  }
  const size_t size = (names.size() + 1) * sizeof(wchar_t);
  replace(Payload(CF_HDROP, sizeof(drop) + size, [&](uint8_t* bytes) {
    std::memcpy(bytes, &drop, sizeof(drop));
    std::memcpy(bytes + sizeof(drop), names.c_str(), size);
  }));
}

void HybridDesktopClipboard::clear() {
  replace();
}

void HybridDesktopClipboard::release() {
  throw std::runtime_error("DesktopClipboard.release cannot release the Windows system clipboard.");
}

} // namespace margelo::nitro::desktop
