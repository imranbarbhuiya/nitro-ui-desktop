#include "AppEvents.hpp"
#include "DesktopPaths.hpp"
#include "Notifications.hpp"
#include <NitroDesktop/AppHostHooks.hpp>
#include <appmodel.h>
#include <shellscalingapi.h>
#include <shlobj.h>
#include <winrt/Windows.ApplicationModel.h>
#include <cstdio>
#include <cwchar>
#include <memory>
#include <stdexcept>

const wchar_t* nitroWindowsAppId();

namespace margelo::nitro::desktop {
namespace {

using winrt::Windows::ApplicationModel::StartupTask;
using winrt::Windows::ApplicationModel::StartupTaskState;
using Status = LaunchAtLoginStatus;

bool packaged = false;
StartupTask startupTask{nullptr};
bool enabling = false;
uint64_t loginGeneration = 0;

void checkStatus(LSTATUS status) {
  if (status != ERROR_SUCCESS) winrt::throw_hresult(HRESULT_FROM_WIN32(status));
}

std::wstring applicationId() {
  if (!packaged) return nitroWindowsAppId();
  UINT32 length = 0;
  const auto status = GetCurrentApplicationUserModelId(&length, nullptr);
  if (status != ERROR_INSUFFICIENT_BUFFER) checkStatus(status);
  std::wstring id(length, L'\0');
  checkStatus(GetCurrentApplicationUserModelId(&length, id.data()));
  id.resize(length - 1);
  return id;
}

winrt::fire_and_forget discoverStartupTask(std::function<void()> ready) {
  try {
    startupTask = co_await StartupTask::GetAsync(L"NitroDesktopStartup");
  } catch (const winrt::hresult_error& error) {
    // Keep the app usable with a custom manifest that does not declare the optional task.
    std::fprintf(stderr, "DesktopApp: startup task unavailable: %s\n", winrt::to_string(error.message()).c_str());
  }
  windows::enqueueOnUIThread(std::move(ready));
}

winrt::fire_and_forget requestEnable(winrt::Windows::Foundation::IAsyncOperation<StartupTaskState> request) {
  const auto runtime = loginGeneration;
  try {
    co_await request;
    enabling = false;
  } catch (...) {
    enabling = false;
    if (runtime == loginGeneration) nitroui::UncaughtErrorReporter::report(ErrorSource::UICallback, std::current_exception());
  }
}

// Only touch our own exact command. In particular, do not remove another install's startup entry.
constexpr auto runKey = L"Software\\Microsoft\\Windows\\CurrentVersion\\Run";
std::wstring startupValue() {
  return std::wstring(L"NitroDesktop.") + nitroWindowsAppId();
}

std::wstring startupCommand() {
  std::wstring path(32768, L'\0');
  const DWORD length = GetModuleFileNameW(nullptr, path.data(), static_cast<DWORD>(path.size()));
  if (!length || length == path.size()) winrt::throw_last_error();
  path.resize(length);
  return L"\"" + path + L"\"";
}

enum class Registration { Missing, Ours, Other };

Registration registration(const std::wstring& name, const std::wstring& command) {
  wchar_t entry[261]{};
  DWORD bytes = sizeof(entry);
  const auto result = RegGetValueW(HKEY_CURRENT_USER, runKey, name.c_str(), RRF_RT_REG_SZ, nullptr, entry, &bytes);
  if (result == ERROR_FILE_NOT_FOUND || result == ERROR_PATH_NOT_FOUND) return Registration::Missing;
  if (result == ERROR_MORE_DATA || result == ERROR_UNSUPPORTED_TYPE) return Registration::Other;
  checkStatus(result);
  return bytes == (command.size() + 1) * sizeof(wchar_t) && command == entry ? Registration::Ours : Registration::Other;
}

bool setStartupRegistration(bool enabled) {
  const auto command = startupCommand();
  const auto name = startupValue();
  const auto current = registration(name, command);
  if (current == Registration::Other) {
    throw std::runtime_error("DesktopApp: another command owns this app's startup entry.");
  }
  if (enabled && current == Registration::Missing) {
    if (command.size() > 260) throw std::runtime_error("DesktopApp: the startup command exceeds 260 characters.");
    checkStatus(RegSetKeyValueW(HKEY_CURRENT_USER, runKey, name.c_str(), REG_SZ, command.c_str(),
                               static_cast<DWORD>((command.size() + 1) * sizeof(wchar_t))));
  } else if (!enabled && current == Registration::Ours) {
    checkStatus(RegDeleteKeyValueW(HKEY_CURRENT_USER, runKey, name.c_str()));
  }
  return true;
}

Status unpackagedStartupStatus() {
  const auto name = startupValue();
  if (registration(name, startupCommand()) != Registration::Ours) return Status::DISABLED;
  // Disabling a Run item in Startup Apps leaves the command intact. Read only this app's approval record.
  // Its format is not a public contract, so avoid guessing about other sizes or state values.
  constexpr auto approvals = L"Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\StartupApproved\\Run";
  DWORD record[3]{};
  DWORD size = sizeof(record);
  const auto result = RegGetValueW(HKEY_CURRENT_USER, approvals, name.c_str(), RRF_RT_REG_BINARY, nullptr, record, &size);
  if (result == ERROR_FILE_NOT_FOUND || result == ERROR_PATH_NOT_FOUND) return Status::ENABLED;
  if (result != ERROR_SUCCESS || size != sizeof(record)) return Status::UNSUPPORTED;
  switch (record[0]) {
    case 2: return Status::ENABLED;
    case 3: return Status::REQUIRESAPPROVAL;
    default: return Status::UNSUPPORTED;
  }
}

std::wstring knownFolder(REFKNOWNFOLDERID id) {
  PWSTR value = nullptr;
  const auto hr = SHGetKnownFolderPath(id, KF_FLAG_DONT_VERIFY, nullptr, &value);
  const std::unique_ptr<wchar_t, decltype(&CoTaskMemFree)> owned(value, CoTaskMemFree);
  winrt::check_hresult(hr);
  return owned.get();
}

std::wstring systemPath(SystemPathName name) {
  switch (name) {
    case SystemPathName::HOME: return knownFolder(FOLDERID_Profile);
    case SystemPathName::DESKTOP: return knownFolder(FOLDERID_Desktop);
    case SystemPathName::DOCUMENTS: return knownFolder(FOLDERID_Documents);
    case SystemPathName::DOWNLOADS: return knownFolder(FOLDERID_Downloads);
    case SystemPathName::APPDATA: return knownFolder(FOLDERID_RoamingAppData);
    case SystemPathName::CACHE:
    case SystemPathName::LOGS:
      return knownFolder(FOLDERID_LocalAppData) + L"\\" + nitroWindowsAppId() +
             (name == SystemPathName::CACHE ? L"\\Cache" : L"\\Logs");
    case SystemPathName::TEMP: {
      std::wstring path(32768, L'\0');
      const DWORD length = GetTempPathW(static_cast<DWORD>(path.size()), path.data());
      if (!length || length >= path.size()) winrt::throw_last_error();
      path.resize(length);
      return path;
    }
  }
  throw std::invalid_argument("DesktopApp: unknown path.");
}

struct MonitorEnumeration {
  std::vector<DisplayInfo> screens;
  std::exception_ptr error;

  static BOOL CALLBACK visit(HMONITOR monitor, HDC, LPRECT, LPARAM parameter) noexcept {
    auto& enumeration = *reinterpret_cast<MonitorEnumeration*>(parameter);
    try {
      MONITORINFOEXW info{};
      info.cbSize = sizeof(info);
      winrt::check_bool(GetMonitorInfoW(monitor, &info));
      DISPLAY_DEVICEW device{};
      device.cb = sizeof(device);
      const auto name = EnumDisplayDevicesW(info.szDevice, 0, &device, 0) && device.DeviceString[0]
                            ? device.DeviceString : info.szDevice;
      UINT x = 96, y = 96;
      winrt::check_hresult(GetDpiForMonitor(monitor, MDT_EFFECTIVE_DPI, &x, &y));
      const double scale = x / 96.0;
      const auto frame = [scale](const RECT& rect) {
        return WindowFrame(rect.left / scale, rect.top / scale, (rect.right - rect.left) / scale, (rect.bottom - rect.top) / scale);
      };
      enumeration.screens.emplace_back(winrt::to_string(info.szDevice), winrt::to_string(name),
                                       frame(info.rcMonitor), frame(info.rcWork), scale, (info.dwFlags & MONITORINFOF_PRIMARY) != 0);
      return TRUE;
    } catch (...) {
      enumeration.error = std::current_exception();
      return FALSE;
    }
  }
};

} // namespace

void app::prepare(std::function<void()> ready) {
  UINT32 length = 0;
  packaged = GetCurrentPackageFullName(&length, nullptr) == ERROR_INSUFFICIENT_BUFFER;
  if (!packaged) {
    // Use the same ID on the root window and on its jump list.
    winrt::check_hresult(SetCurrentProcessExplicitAppUserModelID(nitroWindowsAppId()));
  }
  observeLifecycle();
  observeActivations();
  if (packaged) {
    windows::addRuntimeTeardownHook([] { ++loginGeneration; });
    discoverStartupTask(std::move(ready));
  } else {
    ready();
  }
}

void app::shutdown() noexcept { notifications::shutdown(); }

LaunchAtLoginStatus HybridDesktopApp::getLaunchAtLoginStatus() try {
  if (!packaged) return unpackagedStartupStatus();
  if (!startupTask) return Status::NOTFOUND;
  if (enabling) return Status::REQUIRESAPPROVAL;
  switch (startupTask.State()) {
    case StartupTaskState::Enabled:
    case StartupTaskState::EnabledByPolicy: return Status::ENABLED;
    case StartupTaskState::Disabled: return Status::DISABLED;
    case StartupTaskState::DisabledByUser: return Status::REQUIRESAPPROVAL;
    default: return Status::UNSUPPORTED;
  }
} catch (const winrt::hresult_error& error) {
  throw std::runtime_error("DesktopApp.getLaunchAtLoginStatus: " + winrt::to_string(error.message()));
}

bool HybridDesktopApp::setLaunchAtLogin(bool enabled) try {
  if (!packaged) return setStartupRegistration(enabled);
  if (!startupTask) throw std::runtime_error("DesktopApp: missing NitroDesktopStartup task in the MSIX manifest.");
  if (enabling) return enabled;
  const auto state = startupTask.State();
  if (enabled && state == StartupTaskState::Disabled) {
    // Windows may ask for approval. Never block the UI thread waiting for the user's decision.
    auto request = startupTask.RequestEnableAsync();
    enabling = true;
    requestEnable(std::move(request));
    return true;
  }
  if (!enabled && state == StartupTaskState::Enabled) startupTask.Disable();
  const auto status = getLaunchAtLoginStatus();
  return enabled ? (status == Status::ENABLED || status == Status::REQUIRESAPPROVAL)
                 : (status == Status::DISABLED || status == Status::REQUIRESAPPROVAL);
} catch (const winrt::hresult_error& error) {
  throw std::runtime_error("DesktopApp.setLaunchAtLogin: " + winrt::to_string(error.message()));
}

void HybridDesktopApp::addRecentDocument(const std::string& path) try {
  const auto target = existingLocalPath(path);
  const auto id = applicationId();
  winrt::com_ptr<IShellItem> item;
  winrt::check_hresult(SHCreateItemFromParsingName(target.c_str(), nullptr, IID_PPV_ARGS(item.put())));
  SHARDAPPIDINFO recent{item.get(), id.c_str()};
  SHAddToRecentDocs(SHARD_APPIDINFO, &recent);
} catch (const winrt::hresult_error& error) {
  throw std::runtime_error("DesktopApp.addRecentDocument: " + winrt::to_string(error.message()));
}

void HybridDesktopApp::clearRecentDocuments() try {
  // SHAddToRecentDocs(..., nullptr) would clear the entire user's history.
  winrt::com_ptr<IApplicationDestinations> destinations;
  winrt::check_hresult(CoCreateInstance(CLSID_ApplicationDestinations, nullptr, CLSCTX_INPROC_SERVER, IID_PPV_ARGS(destinations.put())));
  winrt::check_hresult(destinations->SetAppID(applicationId().c_str()));
  winrt::check_hresult(destinations->RemoveAllDestinations());
} catch (const winrt::hresult_error& error) {
  throw std::runtime_error("DesktopApp.clearRecentDocuments: " + winrt::to_string(error.message()));
}

std::string HybridDesktopApp::getPath(SystemPathName name) try {
  auto path = systemPath(name);
  while (path.size() > 3 && path.back() == L'\\') path.pop_back();
  return winrt::to_string(path);
} catch (const winrt::hresult_error& error) {
  throw std::runtime_error("DesktopApp.getPath: " + winrt::to_string(error.message()));
}

std::string HybridDesktopApp::getLocale() try {
  wchar_t name[LOCALE_NAME_MAX_LENGTH]{};
  winrt::check_bool(GetUserDefaultLocaleName(name, LOCALE_NAME_MAX_LENGTH));
  return winrt::to_string(name);
} catch (const winrt::hresult_error& error) {
  throw std::runtime_error("DesktopApp.getLocale: " + winrt::to_string(error.message()));
}

std::vector<std::string> HybridDesktopApp::getPreferredLanguages() try {
  ULONG count = 0, size = 0;
  winrt::check_bool(GetUserPreferredUILanguages(MUI_LANGUAGE_NAME, &count, nullptr, &size));
  std::vector<wchar_t> names(size);
  winrt::check_bool(GetUserPreferredUILanguages(MUI_LANGUAGE_NAME, &count, names.data(), &size));
  std::vector<std::string> languages;
  for (auto name = names.data(); *name; name += std::wcslen(name) + 1) languages.push_back(winrt::to_string(name));
  return languages;
} catch (const winrt::hresult_error& error) {
  throw std::runtime_error("DesktopApp.getPreferredLanguages: " + winrt::to_string(error.message()));
}

bool HybridDesktopApp::isReducedMotionEnabled() try {
  return !winrt::Windows::UI::ViewManagement::UISettings().AnimationsEnabled();
} catch (const winrt::hresult_error& error) {
  throw std::runtime_error("DesktopApp.isReducedMotionEnabled: " + winrt::to_string(error.message()));
}

double HybridDesktopApp::getAccentColor() try {
  using namespace winrt::Windows::UI::ViewManagement;
  const auto accent = UISettings().GetColorValue(UIColorType::Accent);
  return (uint32_t{accent.R} << 24) | (uint32_t{accent.G} << 16) | (uint32_t{accent.B} << 8) | accent.A;
} catch (const winrt::hresult_error& error) {
  throw std::runtime_error("DesktopApp.getAccentColor: " + winrt::to_string(error.message()));
}

std::vector<DisplayInfo> HybridDesktopApp::getScreens() try {
  MonitorEnumeration enumeration;
  const auto result = EnumDisplayMonitors(nullptr, nullptr, MonitorEnumeration::visit, reinterpret_cast<LPARAM>(&enumeration));
  if (enumeration.error) std::rethrow_exception(enumeration.error);
  winrt::check_bool(result);
  return std::move(enumeration.screens);
} catch (const winrt::hresult_error& error) {
  throw std::runtime_error("DesktopApp.getScreens: " + winrt::to_string(error.message()));
}

} // namespace margelo::nitro::desktop
