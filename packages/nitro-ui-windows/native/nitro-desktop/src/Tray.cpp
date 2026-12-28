#include "ImagePixels.hpp"
#include "Menu.hpp"
#include <NitroDesktop/HybridDesktopTray.hpp>
#include <NitroUIErrors/UncaughtErrorReporter.hpp>
#include <NitroModules/WindowsUIThread.hpp>
#include <NitroUIRenderer/HybridImage.hpp>
#include <shellapi.h>
#include <algorithm>
#include <cstdint>
#include <cstdio>
#include <cstring>
#include <iterator>
#include <map>
#include <mutex>
#include <stdexcept>
#include <string_view>
#include <type_traits>
#include <utility>
#include <winrt/base.h>

namespace margelo::nitro::desktop {
namespace {

namespace images = renderer::images;
using Icon = std::unique_ptr<std::remove_pointer_t<HICON>, decltype(&DestroyIcon)>;
constexpr wchar_t receiverClass[] = L"NitroDesktopTray";
constexpr UINT trayClick = WM_APP + 1;
constexpr UINT iconId = 1; // Each tray owns a separate receiver.
constexpr UINT_PTR retryTimer = 1;
UINT taskbarCreated = 0;
std::map<HWND, std::shared_ptr<DesktopTrayState>> trays;

Icon ownIcon(HICON icon) {
  if (!icon) throw std::runtime_error("DesktopTray: could not create the notification area icon.");
  return Icon(icon, DestroyIcon);
}

// The renderer and a 32-bit icon both use premultiplied BGRA. Centre a non-square image on a transparent square.
Icon makeIcon(const images::SharedPixels& source) {
  const auto side = static_cast<uint32_t>(std::clamp(GetSystemMetrics(SM_CXSMICON), 16, 128));
  const auto longest = std::max(source->width, source->height);
  const auto fit = [&](uint32_t extent) { return std::max(1u, (extent * side + longest / 2) / longest); };
  const auto pixels = longest == side ? source : images::scaled(*source, fit(source->width), fit(source->height));
  const auto left = (side - pixels->width) / 2;
  const auto top = (side - pixels->height) / 2;
  const auto stride = (side + 15) / 16 * 2; // Each row in a monochrome bitmap is word-aligned.
  std::vector<uint8_t> maskBits(stride * side, 0xff);
  BITMAPINFO info{};
  info.bmiHeader.biSize = sizeof(BITMAPINFOHEADER);
  info.bmiHeader.biWidth = static_cast<LONG>(side);
  info.bmiHeader.biHeight = -static_cast<LONG>(side);
  info.bmiHeader.biPlanes = 1;
  info.bmiHeader.biBitCount = 32;
  info.bmiHeader.biCompression = BI_RGB;
  void* bits = nullptr;
  auto bitmap = CreateDIBSection(nullptr, &info, DIB_RGB_COLORS, &bits, nullptr, 0);
  if (!bitmap) throw std::runtime_error("DesktopTray: could not allocate the icon bitmap.");
  std::memset(bits, 0, side * side * 4);
  for (uint32_t y = 0; y < pixels->height; ++y) {
    const auto* row = pixels->data.data() + y * pixels->width * 4;
    std::memcpy(static_cast<uint8_t*>(bits) + ((top + y) * side + left) * 4, row, pixels->width * 4);
    for (uint32_t x = 0; x < pixels->width; ++x) {
      if (row[x * 4 + 3]) maskBits[(top + y) * stride + (left + x) / 8] &= ~(0x80u >> ((left + x) % 8));
    }
  }
  auto mask = CreateBitmap(side, side, 1, 1, maskBits.data());
  ICONINFO image{TRUE, 0, 0, mask, bitmap};
  auto icon = mask ? CreateIconIndirect(&image) : nullptr;
  if (mask) DeleteObject(mask);
  DeleteObject(bitmap);
  return ownIcon(icon);
}

Icon fileIcon(const std::string& path) {
  const auto bytes = images::readFile(path);
  const images::DecodeTarget target{128, 128, true};
  return makeIcon(images::decode(bytes.data(), bytes.size(), target, 1, images::Origin::Data, images::generation()).pixels);
}

void checkTitle(const std::string& title) {
  if (!title.empty()) throw std::invalid_argument("DesktopTray.title is available only on macOS. Use tooltip on Windows.");
}

[[noreturn]] void unsupportedSymbol() {
  throw std::invalid_argument("DesktopTray SF Symbols are available only on macOS. Use an image or file on Windows.");
}

void copyTooltip(NOTIFYICONDATAW& data, const std::string& tooltip) {
  const auto wide = winrt::to_hstring(tooltip);
  if (tooltip.find('\0') != std::string::npos || wide.size() >= std::size(data.szTip)) {
    throw std::invalid_argument("DesktopTray: a tooltip cannot contain NUL or exceed 127 UTF-16 code units.");
  }
  std::copy_n(wide.c_str(), wide.size() + 1, data.szTip);
}

} // namespace

struct DesktopTrayState {
  NOTIFYICONDATAW data{};
  Icon icon{nullptr, DestroyIcon};
  std::shared_ptr<menu::Model> attached;
  std::optional<Callback<void(TrayClickButton)>> listener;
  unsigned retries = 0;

  bool publish() {
    // TaskbarCreated also arrives on a DPI change, when Explorer may still know the icon.
    if (!Shell_NotifyIconW(NIM_ADD, &data) && !Shell_NotifyIconW(NIM_MODIFY, &data)) return false;
    data.uVersion = NOTIFYICON_VERSION_4;
    if (Shell_NotifyIconW(NIM_SETVERSION, &data)) return true;
    Shell_NotifyIconW(NIM_DELETE, &data);
    return false;
  }

  void restore() {
    KillTimer(data.hWnd, retryTimer);
    if (publish()) {
      retries = 0;
      return;
    }
    // Explorer's notification area may not yet be accepting icons after a restart.
    if (retries++ < 5 && SetTimer(data.hWnd, retryTimer, 1000, nullptr)) return;
    retries = 0;
    std::fprintf(stderr, "DesktopTray: could not restore the notification area icon after the taskbar changed.\n");
  }

  void update() {
    // Keep the latest icon and tooltip while Explorer is down. A pending retry or TaskbarCreated publishes both.
    if (retries == 0 && !Shell_NotifyIconW(NIM_MODIFY, &data)) restore();
  }

  void setIcon(Icon replacement) {
    icon = std::move(replacement);
    data.hIcon = icon.get();
    update();
  }

  void setMenu(std::shared_ptr<menu::Model> next) {
    if (auto previous = std::exchange(attached, std::move(next))) menu::dismiss(previous);
  }

  void click(TrayClickButton button, POINT point) {
    if (auto callback = listener) {
      try {
        callback->callSync(button);
      } catch (...) {
        nitroui::UncaughtErrorReporter::report(ErrorSource::UICallback, std::current_exception());
      }
    }
    // JS may replace or clear the menu, or remove this tray while handling the click.
    if (data.hWnd && attached) menu::popup(attached, data.hWnd, point);
  }

  void remove() {
    const auto hwnd = data.hWnd;
    trays.erase(hwnd);
    Shell_NotifyIconW(NIM_DELETE, &data);
    data.hWnd = nullptr;
    listener.reset();
    setMenu(nullptr);
    DestroyWindow(hwnd);
    icon.reset();
  }
};

namespace {

LRESULT CALLBACK receive(HWND hwnd, UINT message, WPARAM wParam, LPARAM lParam) noexcept {
  if (message == WM_CLOSE) return 0;
  const auto entry = trays.find(hwnd);
  if (entry == trays.end()) return DefWindowProcW(hwnd, message, wParam, lParam);
  const auto state = entry->second;
  try {
    if (message == taskbarCreated) {
      state->retries = 0;
      state->restore();
      return 0;
    }
    if (message == WM_TIMER && wParam == retryTimer) {
      state->restore();
      return 0;
    }
    if (message == menu::trayMenuCancelled) {
      // A click outside the menu may have already moved focus to another app.
      if (GetForegroundWindow() == hwnd) Shell_NotifyIconW(NIM_SETFOCUS, &state->data);
      return 0;
    }
    if (message == trayClick) {
      if (HIWORD(lParam) != iconId) return 0;
      // Version 4 sends both low-level mouse messages and semantic notifications. Handle only the latter.
      const auto action = LOWORD(lParam);
      if (action != NIN_SELECT && action != NIN_KEYSELECT && action != WM_CONTEXTMENU) return 0;
      POINT point{static_cast<short>(LOWORD(wParam)), static_cast<short>(HIWORD(wParam))};
      // The shell supplies an anchor in wParam for selection events, but not for WM_CONTEXTMENU.
      if (action == WM_CONTEXTMENU || (point.x == -1 && point.y == -1)) {
        NOTIFYICONIDENTIFIER id{sizeof(NOTIFYICONIDENTIFIER), hwnd, iconId};
        RECT bounds{};
        if (SUCCEEDED(Shell_NotifyIconGetRect(&id, &bounds))) {
          point = {(bounds.left + bounds.right) / 2, (bounds.top + bounds.bottom) / 2};
        } else {
          GetCursorPos(&point);
        }
      }
      state->click(action == WM_CONTEXTMENU ? TrayClickButton::RIGHT : TrayClickButton::LEFT, point);
      return 0;
    }
  } catch (...) {
    nitroui::UncaughtErrorReporter::report(ErrorSource::UICallback, std::current_exception());
    return 0;
  }
  return DefWindowProcW(hwnd, message, wParam, lParam);
}

void registerReceiver() {
  static std::once_flag once;
  std::call_once(once, [] {
    taskbarCreated = RegisterWindowMessageW(L"TaskbarCreated");
    WNDCLASSW description{};
    description.hInstance = GetModuleHandleW(nullptr);
    description.lpszClassName = receiverClass;
    description.lpfnWndProc = receive;
    if (!taskbarCreated || !RegisterClassW(&description)) throw std::runtime_error("DesktopTray: cannot register the tray receiver.");
    windows::addRuntimeTeardownHook([] {
      while (!trays.empty()) {
        const auto state = trays.begin()->second;
        state->remove();
      }
    });
  });
}

Icon defaultIcon() {
  const auto app = LoadImageW(GetModuleHandleW(nullptr), MAKEINTRESOURCEW(1), IMAGE_ICON, GetSystemMetrics(SM_CXSMICON), GetSystemMetrics(SM_CYSMICON), 0);
  return ownIcon(app ? static_cast<HICON>(app) : CopyIcon(LoadIcon(nullptr, IDI_APPLICATION)));
}

} // namespace

HybridDesktopTray::HybridDesktopTray(const TrayOptions& options) {
  if (options.title) checkTitle(*options.title);
  const bool fromFile = options.iconPath && !options.iconPath->empty();
  if (!fromFile && options.symbolName && !options.symbolName->empty()) unsupportedSymbol();
  auto state = std::make_shared<DesktopTrayState>();
  auto& data = state->data;
  if (options.tooltip) copyTooltip(data, *options.tooltip);
  state->icon = fromFile ? fileIcon(*options.iconPath) : defaultIcon();
  registerReceiver();
  // A message-only HWND would miss TaskbarCreated broadcasts when Explorer restarts.
  data.cbSize = sizeof(data);
  data.hWnd = CreateWindowExW(WS_EX_TOOLWINDOW, receiverClass, L"", WS_POPUP, 0, 0, 0, 0, nullptr, nullptr, GetModuleHandleW(nullptr), nullptr);
  if (!data.hWnd) throw std::runtime_error("DesktopTray: cannot create the tray receiver.");
  data.uID = iconId;
  data.uFlags = NIF_ICON | NIF_MESSAGE | NIF_TIP | NIF_SHOWTIP;
  data.uCallbackMessage = trayClick;
  data.hIcon = state->icon.get();
  try {
    if (!state->publish()) throw std::runtime_error("DesktopTray: could not add the icon to the Windows notification area. Is Explorer running?");
    trays.emplace(data.hWnd, state);
  } catch (...) {
    state->remove();
    throw;
  }
  _state = state;
}

std::shared_ptr<DesktopTrayState> HybridDesktopTray::active() const {
  const auto state = _state.lock();
  return state && state->data.hWnd ? state : nullptr;
}

bool HybridDesktopTray::getIsRemoved() { return !active(); }
std::string HybridDesktopTray::getTitle() { return {}; }
void HybridDesktopTray::setTitle(const std::string& title) {
  if (active()) checkTitle(title);
}
std::string HybridDesktopTray::getTooltip() {
  if (const auto state = active()) return winrt::to_string(std::wstring_view(state->data.szTip));
  return {};
}
void HybridDesktopTray::setTooltip(const std::string& tooltip) {
  if (const auto state = active()) {
    copyTooltip(state->data, tooltip);
    state->update();
  }
}

// Windows draws the icon's own colors and alpha. Template tinting is an AppKit feature.
void HybridDesktopTray::setIconFromFile(const std::string& path, bool) {
  if (const auto state = active()) state->setIcon(fileIcon(path));
}
void HybridDesktopTray::setIconFromImage(const std::shared_ptr<renderer::HybridImageSpec>& image, bool) {
  if (const auto state = active()) state->setIcon(makeIcon(renderer::HybridImage::from(image)->pixels()));
}
void HybridDesktopTray::setIconFromSymbol(const std::string&, bool) {
  if (active()) unsupportedSymbol();
}
void HybridDesktopTray::setMenu(const std::vector<FlatMenuItem>& items, const Callback<void(const std::string&)>& onClick) {
  if (const auto state = active()) state->setMenu(items.empty() ? nullptr : menu::make(items, onClick));
}
void HybridDesktopTray::clearMenu() {
  if (const auto state = active()) state->setMenu(nullptr);
}
void HybridDesktopTray::setOnClickListener(const std::optional<Callback<void(TrayClickButton)>>& listener) {
  if (const auto state = active()) state->listener = listener;
}
void HybridDesktopTray::remove() {
  if (const auto state = active()) state->remove();
}

} // namespace margelo::nitro::desktop
