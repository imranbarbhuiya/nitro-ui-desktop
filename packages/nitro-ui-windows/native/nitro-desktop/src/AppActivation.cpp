#include "AppEvents.hpp"
#include "Notifications.hpp"
#include <NitroDesktop/AppHostHooks.hpp>
#include <NitroModules/NitroDefines.hpp>
#include <NitroUIRenderer/HybridApplication.hpp>
#include <appmodel.h>
#include <shellapi.h>
#include <shlwapi.h>
#include <winrt/Microsoft.Windows.AppLifecycle.h>
#include <winrt/Microsoft.Windows.AppNotifications.h>
#include <winrt/Windows.ApplicationModel.Activation.h>
#include <winrt/Windows.Storage.h>
#include <chrono>
#include <cstdio>
#include <cstdlib>
#include <memory>
#include <stdexcept>
#include <utility>

namespace margelo::nitro::desktop {
namespace {

using namespace winrt::Microsoft::Windows::AppLifecycle;
namespace activation = winrt::Windows::ApplicationModel::Activation;
using Arguments = std::vector<std::string>;

app::OpenEvents<Arguments> files;
app::OpenEvents<std::string> urls;
app::Listeners<const Arguments&> secondInstances;
AppInstance primary{nullptr};
winrt::handle ownerMarker;
winrt::event_token activated{};
uint64_t registrationId = 0;
AppActivationArguments launch{nullptr};
size_t redirects = 0;
std::function<void()> deferredExit;
winrt::Microsoft::UI::Dispatching::DispatcherQueueTimer exitTimeout{nullptr};

// After UnregisterKey followed by another registration, App SDK 2.7.2 can report the key as taken yet
// return null from FindOrRegisterForKey. The SDK still lists the process. Keep a marker only for the
// lifetime of the registration so we can identify it among this app's instances without guessing.
std::wstring markerName(const std::wstring& key, DWORD pid) {
  return L"Local\\NitroDesktop.Instance." + std::to_wstring(pid) + L"." + key;
}

AppInstance registeredOwner(const std::wstring& key) {
  for (const auto& candidate : AppInstance::GetInstances()) {
    if (candidate.IsCurrent()) continue;
    winrt::handle marker{OpenEventW(SYNCHRONIZE, FALSE, markerName(key, candidate.ProcessId()).c_str())};
    if (marker) return candidate;
  }
  return nullptr;
}

struct Activation {
  Arguments args;
  Arguments paths;
  Arguments links;
  winrt::hstring notification;

  void addArgument(const std::wstring& value) {
    if (value.empty() || value.front() == L'-') return;
    if (UrlIsW(value.c_str(), URLIS_FILEURL)) {
      std::wstring path(32768, L'\0');
      DWORD length = static_cast<DWORD>(path.size());
      if (SUCCEEDED(PathCreateFromUrlW(value.c_str(), path.data(), &length, 0))) {
        paths.push_back(winrt::to_string(path.c_str()));
      }
    } else if (!PathIsRelativeW(value.c_str())) {
      paths.push_back(winrt::to_string(value));
    } else if (PathIsURLW(value.c_str())) {
      links.push_back(winrt::to_string(value));
    }
  }

  void addArguments(int start, int count, wchar_t** values, bool redirected) {
    for (int i = start; i < count; ++i) {
#if defined(NITRO_DEBUG)
      if (_wcsicmp(values[i], L"-NitroUIDevServerURL") == 0) {
        ++i;
        continue;
      }
#endif
      if (redirected) args.push_back(winrt::to_string(values[i]));
      addArgument(values[i]);
    }
  }

  void dispatch(bool redirected) {
    if (redirected) secondInstances.emit(args);
    if (!notification.empty()) notifications::receive(notification);
    if (!paths.empty()) files.push(std::move(paths));
    for (auto& url : links) {
      renderer::HybridApplication::openURL(url);
      urls.push(std::move(url));
    }
  }
};

bool launchIncludesExecutable(const wchar_t* first) {
  // Unpackaged AppInstance launch activations contain GetCommandLineW(), even when argv[0] was relative
  // to the other process's working directory. Packaged activation data can omit the executable.
  UINT32 length = 0;
  if (GetCurrentPackageFullName(&length, nullptr) == APPMODEL_ERROR_NO_PACKAGE) return true;
  if (_wcsicmp(first, __wargv[0]) == 0) return true;
  std::wstring binary(32768, L'\0'), path(32768, L'\0');
  const DWORD binaryLength = GetModuleFileNameW(nullptr, binary.data(), static_cast<DWORD>(binary.size()));
  const DWORD pathLength = GetFullPathNameW(first, static_cast<DWORD>(path.size()), path.data(), nullptr);
  return binaryLength && binaryLength < binary.size() && pathLength && pathLength < path.size() &&
         _wcsicmp(binary.c_str(), path.c_str()) == 0;
}

Activation decode(const AppActivationArguments& event, bool redirected) {
  Activation result;
  result.args.emplace_back(winrt::to_string(__wargv[0]));
  if (event && event.Kind() == ExtendedActivationKind::File) {
    for (const auto& item : event.Data().as<activation::IFileActivatedEventArgs>().Files()) {
      const auto path = winrt::to_string(item.Path());
      if (path.empty()) continue;
      result.args.push_back(path);
      result.paths.push_back(path);
    }
  } else if (event && event.Kind() == ExtendedActivationKind::AppNotification) {
    // The sender can exit as soon as the Activated handler returns. Copy the argument while its COM object is alive.
    result.notification = event.Data().as<winrt::Microsoft::Windows::AppNotifications::AppNotificationActivatedEventArgs>().Argument();
  } else if (event && event.Kind() == ExtendedActivationKind::Protocol) {
    const auto uri = event.Data().as<activation::IProtocolActivatedEventArgs>().Uri().AbsoluteUri();
    result.args.push_back(winrt::to_string(uri));
    result.addArgument(uri.c_str());
  } else if (redirected && event && event.Kind() == ExtendedActivationKind::Launch) {
    // Packaged launch arguments can omit argv[0]. Unpackaged activations carry the whole command line.
    const auto arguments = event.Data().as<activation::ILaunchActivatedEventArgs>().Arguments();
    if (!arguments.empty()) {
      int count = 0;
      std::unique_ptr<LPWSTR, decltype(&LocalFree)> args(CommandLineToArgvW(arguments.c_str(), &count), LocalFree);
      if (!args) winrt::throw_last_error();
      const int start = count && launchIncludesExecutable(args.get()[0]) ? 1 : 0;
      result.addArguments(start, count, args.get(), true);
    }
  } else if (!redirected && (!event || event.Kind() == ExtendedActivationKind::Launch)) {
    result.addArguments(1, __argc, __wargv, false);
  }
  return result;
}

void finishExit() {
  if (!deferredExit) return;
  exitTimeout.Stop();
  exitTimeout = nullptr;
  auto exit = std::exchange(deferredExit, {});
  exit();
}

winrt::fire_and_forget finishRedirect(winrt::Windows::Foundation::IAsyncAction operation) {
  try {
    co_await operation;
  } catch (...) {
    // The JS runtime may already be gone when the other process exits or fails to receive the activation.
    std::fprintf(stderr, "DesktopApp: redirecting activation failed (HRESULT 0x%08lx).\n", static_cast<long>(winrt::to_hresult()));
  }
  if (--redirects == 0) finishExit();
}

} // namespace

void app::observeActivations() {
  windows::addRuntimeTeardownHook([] {
    secondInstances.clear();
    files.reset();
    urls.reset();
    HybridDesktopApp::releaseSingleInstanceLock();
  });
  // On a cold toast launch GetActivatedEventArgs waits for the COM server registered by prepare().
  if (!notifications::prepare()) return;
  // Run just once for this process. A reload must not reopen the launch documents.
  try {
    launch = AppInstance::GetCurrent().GetActivatedEventArgs();
    decode(launch, false).dispatch(false);
  } catch (...) {
    // The shell's activation data can be unavailable, for example when a launch file is no longer accessible.
    std::fprintf(stderr, "DesktopApp: rich activation unavailable (HRESULT 0x%08lx).\n", static_cast<long>(winrt::to_hresult()));
    try {
      decode(AppActivationArguments{nullptr}, false).dispatch(false);
    } catch (...) {
      std::fprintf(stderr, "DesktopApp: could not decode launch arguments. Starting without open events.\n");
    }
  }
}

void app::open(const std::string& url) {
  HybridDesktopApp::activate();
  if (url.empty()) return;
  renderer::HybridApplication::openURL(url);
  urls.push(std::string(url));
}

void app::exitWhenReady(std::function<void()> exit) {
  if (redirects == 0) {
    exit();
    return;
  }
  // A suspended or hung primary must not keep a secondary alive indefinitely.
  exitTimeout = winrt::Microsoft::UI::Dispatching::DispatcherQueue::GetForCurrentThread().CreateTimer();
  exitTimeout.Interval(std::chrono::seconds(5));
  exitTimeout.IsRepeating(false);
  exitTimeout.Tick([](auto&&, auto&&) { finishExit(); });
  deferredExit = std::move(exit);
  exitTimeout.Start();
}

bool HybridDesktopApp::requestSingleInstanceLock(const std::string& lockName) try {
  if (lockName.empty()) throw std::invalid_argument("Single-instance lockName must be non-empty.");
  if (primary) return true;
  auto key = std::wstring(winrt::to_hstring(lockName));
  for (auto& c : key) {
    if ((c >= L'a' && c <= L'z') || (c >= L'A' && c <= L'Z') || (c >= L'0' && c <= L'9') ||
        c == L'.' || c == L'_' || c == L'-') continue;
    c = L'_';
  }
  const auto current = AppInstance::GetCurrent();
  const auto id = ++registrationId;
  // Observe before publishing the key so a racing secondary cannot redirect into a listener gap.
  const auto token = current.Activated([id](auto&&, const AppActivationArguments& event) {
    try {
      auto payload = decode(event, true);
      windows::enqueueOnUIThread([id, payload = std::move(payload)]() mutable {
        if (id == registrationId && primary) payload.dispatch(true);
      });
    } catch (...) {
      const auto error = std::current_exception();
      windows::enqueueOnUIThread([id, error] {
        if (id == registrationId && primary) nitroui::UncaughtErrorReporter::report(ErrorSource::UICallback, error);
      });
    }
  });
  AppInstance instance{nullptr};
  try {
    // Another process may just be publishing its marker or releasing the key. Only retry on a missing owner.
    for (unsigned attempt = 0; attempt < 4; ++attempt) {
      if (attempt != 0) Sleep(1);
      instance = AppInstance::FindOrRegisterForKey(key);
      if (!instance) instance = registeredOwner(key);
      if (instance) break;
    }
    if (!instance) throw std::runtime_error("DesktopApp: unable to locate the owner of the single-instance lock.");
    if (instance.IsCurrent()) {
      ownerMarker.attach(CreateEventW(nullptr, TRUE, FALSE, markerName(key, GetCurrentProcessId()).c_str()));
      if (!ownerMarker) {
        const auto error = GetLastError();
        instance.UnregisterKey();
        winrt::throw_hresult(HRESULT_FROM_WIN32(error));
      }
      activated = token;
      primary = instance;
      return true;
    }
  } catch (...) {
    current.Activated(token);
    throw;
  }
  current.Activated(token);
  if (!launch) {
    if (!notifications::prepare()) throw std::runtime_error("DesktopApp: notification activation unavailable.");
    launch = current.GetActivatedEventArgs();
  }
  auto redirect = instance.RedirectActivationToAsync(launch);
  if (launch.Kind() == ExtendedActivationKind::AppNotification) notifications::discardPending();
  ++redirects;
  finishRedirect(std::move(redirect));
  return false;
} catch (const winrt::hresult_error& error) {
  throw std::runtime_error("DesktopApp.requestSingleInstanceLock: " + winrt::to_string(error.message()));
}

void HybridDesktopApp::releaseSingleInstanceLock() try {
  if (!primary) return;
  ++registrationId;
  auto instance = std::exchange(primary, nullptr);
  instance.Activated(activated);
  ownerMarker.close();
  instance.UnregisterKey();
} catch (const winrt::hresult_error& error) {
  throw std::runtime_error("DesktopApp.releaseSingleInstanceLock: " + winrt::to_string(error.message()));
}

DesktopSubscription HybridDesktopApp::addOnSecondInstanceListener(const Callback<void(const Arguments&)>& listener) {
  return secondInstances.add(listener);
}

DesktopSubscription HybridDesktopApp::addOnOpenFilesListener(const Callback<void(const Arguments&)>& listener) {
  return files.add(listener);
}

DesktopSubscription HybridDesktopApp::addOnOpenUrlListener(const Callback<void(const std::string&)>& listener) {
  return urls.add(listener);
}

} // namespace margelo::nitro::desktop
