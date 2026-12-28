#include "WinUI.hpp"
#include "WidgetStore.hpp"
#include <NitroModules/WindowsUIThread.hpp>
#include <NitroWidgets/AppOpening.hpp>
#include <NitroWidgets/DeclaredWidgets.hpp>
#include <appmodel.h>
#include <cwchar>
#include <shellapi.h>
#include <stdexcept>
#include <winrt/Windows.Foundation.h>

namespace margelo::nitro::widgets {
namespace {

constexpr ULONG_PTR kOpen = 0x4E555757;
// A running copy that doesn't answer in this time hangs. A new one starts instead.
constexpr UINT kAnswerTimeout = 3000;

std::function<void(const std::string&)> receiver;

std::wstring appUserModelId() {
  wchar_t id[APPLICATION_USER_MODEL_ID_MAX_LENGTH];
  UINT32 length = static_cast<UINT32>(std::size(id));
  winrt::check_win32(GetCurrentApplicationUserModelId(&length, id));
  return id;
}

std::wstring receiverClass() {
  return L"NitroUI.Widgets.Open." + appUserModelId();
}

LRESULT CALLBACK receiveMessage(HWND window, UINT message, WPARAM wParam, LPARAM lParam) {
  if (message != WM_COPYDATA) return DefWindowProcW(window, message, wParam, lParam);
  const auto* data = reinterpret_cast<const COPYDATASTRUCT*>(lParam);
  if (data == nullptr || data->dwData != kOpen) return FALSE;
  std::string url(static_cast<const char*>(data->lpData), data->lpData == nullptr ? 0 : data->cbData);
  // The other process waits for this answer, so the app's own code runs after it.
  return windows::enqueueOnUIThread([url = std::move(url)] { receiver(url); }) ? TRUE : FALSE;
}

/** `url` as one quoted argument: neither character is valid in a URL, and both would end the quotes early. */
std::wstring quoted(const std::string& url) {
  std::string escaped;
  for (const char c : url) {
    if (c == '"') {
      escaped += "%22";
    } else if (c == '\\') {
      escaped += "%5C";
    } else {
      escaped += c;
    }
  }
  return L"\"" + std::wstring(renderer::toHString(escaped)) + L"\"";
}

} // namespace

void openApp(const std::string& url) {
  const std::wstring app = L"shell:AppsFolder\\" + appUserModelId();
  const std::wstring arguments = url.empty() ? std::wstring(kOpenArgument) : std::wstring(kOpenArgument) + L" " + quoted(url);
  const auto result = reinterpret_cast<INT_PTR>(ShellExecuteW(nullptr, L"open", app.c_str(), arguments.c_str(), nullptr, SW_SHOWNORMAL));
  if (result <= 32) throw std::runtime_error("Windows could not start the app (error " + std::to_string(result) + ").");
}

bool opensThisApp(const std::string& url) {
  const std::string scheme = urlScheme();
  return !scheme.empty() && url.size() > scheme.size() && url[scheme.size()] == ':' && _strnicmp(url.c_str(), scheme.c_str(), scheme.size()) == 0;
}

bool handToRunningApp() {
  int index = 1;
  while (index < __argc && std::wcscmp(__wargv[index], kOpenArgument) != 0) ++index;
  if (index >= __argc || !store::isPackaged()) return false;
  std::string url = index + 1 < __argc ? winrt::to_string(__wargv[index + 1]) : std::string();
  const HWND window = FindWindowExW(HWND_MESSAGE, nullptr, receiverClass().c_str(), nullptr);
  if (window == nullptr) return false;
  // The click gave this process the right to open a window in front. The running app needs it now.
  DWORD process = 0;
  GetWindowThreadProcessId(window, &process);
  AllowSetForegroundWindow(process);
  COPYDATASTRUCT data{kOpen, static_cast<DWORD>(url.size()), url.data()};
  DWORD_PTR taken = FALSE;
  return SendMessageTimeoutW(window, WM_COPYDATA, 0, reinterpret_cast<LPARAM>(&data), SMTO_ABORTIFHUNG, kAnswerTimeout, &taken) != 0 && taken == TRUE;
}

void receiveOpens(std::function<void(const std::string& url)> onOpen) {
  if (!store::isPackaged()) return;
  receiver = std::move(onOpen);
  const auto name = receiverClass();
  WNDCLASSW type{};
  type.lpfnWndProc = receiveMessage;
  type.hInstance = GetModuleHandleW(nullptr);
  type.lpszClassName = name.c_str();
  winrt::check_bool(RegisterClassW(&type));
  winrt::check_bool(CreateWindowExW(0, name.c_str(), nullptr, 0, 0, 0, 0, 0, HWND_MESSAGE, nullptr, type.hInstance, nullptr));
}

} // namespace margelo::nitro::widgets
