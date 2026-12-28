#include "WinUI.hpp"
#include "ReloadSignal.hpp"
#include "WidgetStore.hpp"
#include <NitroModules/NitroLogger.hpp>
#include <NitroModules/ThreadPool.hpp>
#include <NitroWidgets/DeclaredWidgets.hpp>
#include <appmodel.h>
#include <atomic>
#include <winrt/Microsoft.Windows.Widgets.Providers.h>

namespace margelo::nitro::widgets {
namespace {

std::atomic<bool> provider{false};

std::wstring eventName(const std::string& kind) {
  wchar_t family[PACKAGE_FAMILY_NAME_MAX_LENGTH + 1];
  UINT32 length = static_cast<UINT32>(std::size(family));
  winrt::check_win32(GetCurrentPackageFamilyName(&length, family));
  return std::wstring(L"Local\\NitroUI.Widgets.") + family + L"." + std::wstring(renderer::toHString(kind));
}

/** Whether the provider runs, and now knows. */
bool signal(const std::string& kind) {
  const winrt::handle event{OpenEventW(EVENT_MODIFY_STATE, FALSE, eventName(kind).c_str())};
  return event && SetEvent(event.get());
}

/** The provider loads every timeline as it starts, so starting it is the request. */
void startProvider() {
  using winrt::Microsoft::Windows::Widgets::Providers::WidgetManager;
  if (WidgetManager::GetDefault().GetWidgetInfos().size() == 0) return;
  CLSID classId{};
  winrt::check_hresult(CLSIDFromString(providerClassId(), &classId));
  winrt::com_ptr<IUnknown> instance;
  winrt::check_hresult(CoCreateInstance(classId, nullptr, CLSCTX_LOCAL_SERVER, IID_PPV_ARGS(instance.put())));
}

} // namespace

void becomeProvider() {
  provider = true;
}

bool isProvider() {
  return provider;
}

void requestReload(std::vector<std::string> kinds) {
  if (isProvider() || !store::isPackaged()) return;
  ThreadPool::shared().run([kinds = std::move(kinds)] {
    const bool initialized = SUCCEEDED(CoInitializeEx(nullptr, COINIT_MULTITHREADED));
    try {
      bool running = false;
      for (const auto& kind : kinds) running = signal(kind) || running;
      if (!running) startProvider();
    } catch (const winrt::hresult_error& error) {
      // Windows 10, or a PC whose user or policy turned widgets off: there is no board to update.
      Logger::log(LogLevel::Warning, "Widgets", "Could not reach the Widgets Board: %s", winrt::to_string(error.message()).c_str());
    }
    if (initialized) CoUninitialize();
  });
}

struct ReloadListener::Wait {
  std::string kind;
  std::function<void(const std::string&)> onReload;
  winrt::handle event;
  HANDLE registration = nullptr;

  static void CALLBACK signaled(PVOID context, BOOLEAN) {
    const auto* wait = static_cast<const Wait*>(context);
    wait->onReload(wait->kind);
  }
};

ReloadListener::ReloadListener(const std::vector<std::string>& kinds, std::function<void(const std::string&)> onReload) {
  for (const auto& kind : kinds) {
    auto wait = std::make_unique<Wait>();
    wait->kind = kind;
    wait->onReload = onReload;
    wait->event.attach(CreateEventW(nullptr, FALSE, FALSE, eventName(kind).c_str()));
    winrt::check_bool(static_cast<bool>(wait->event));
    winrt::check_bool(RegisterWaitForSingleObject(&wait->registration, wait->event.get(), &Wait::signaled, wait.get(), INFINITE, WT_EXECUTEDEFAULT));
    _waits.push_back(std::move(wait));
  }
}

ReloadListener::~ReloadListener() {
  // Waits for a running callback, so none outlives its context.
  for (const auto& wait : _waits) UnregisterWaitEx(wait->registration, INVALID_HANDLE_VALUE);
}

} // namespace margelo::nitro::widgets
