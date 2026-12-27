#include "AppEvents.hpp"
#include "Notifications.hpp"
#include <NitroDesktop/HybridDesktopNotifications.hpp>
#include <objbase.h>
#include <winrt/Microsoft.Windows.AppNotifications.h>
#include <winrt/Microsoft.Windows.AppNotifications.Builder.h>
#include <winrt/Windows.Data.Xml.Dom.h>
#include <winrt/Windows.Security.Cryptography.h>
#include <atomic>
#include <cstdio>
#include <cstdlib>
#include <deque>
#include <stdexcept>
#include <string_view>
#include <utility>
#include <variant>

namespace margelo::nitro::desktop {
namespace {

using namespace winrt::Microsoft::Windows::AppNotifications;
using namespace winrt::Microsoft::Windows::AppNotifications::Builder;
using winrt::Windows::Security::Cryptography::BinaryStringEncoding;
using winrt::Windows::Security::Cryptography::CryptographicBuffer;

constexpr wchar_t group[] = L"NitroDesktop";
AppNotificationManager manager{nullptr};
winrt::event_token invoked{};
app::OpenEvents<NotificationClickEvent> clicks;
std::atomic<uint64_t> generation{0};

std::string notificationId(const NotificationOptions& options) {
  if (options.id && !options.id->empty()) return *options.id;
  GUID guid{};
  winrt::check_hresult(CoCreateGuid(&guid));
  wchar_t text[39];
  winrt::check_bool(StringFromGUID2(guid, text, 39));
  return winrt::to_string(std::wstring_view(text + 1, 36));
}

// Keep tags short and stable across processes. The activation carries the original ID, even for long IDs.
winrt::hstring tag(const std::string& id) {
  uint64_t hash = 0xcbf29ce484222325ULL;
  for (unsigned char byte : id) hash = (hash ^ byte) * 0x100000001b3ULL;
  char text[17];
  std::snprintf(text, sizeof(text), "%016llx", static_cast<unsigned long long>(hash));
  return winrt::to_hstring(text);
}

// Each button has its own complete argument. Hex keeps arbitrary IDs out of both the SDK's key/value
// escaping and XML attribute normalization (including tabs and newlines).
winrt::hstring encode(const std::string& id) {
  if (id.empty()) return {};
  return CryptographicBuffer::EncodeToHexString(
      CryptographicBuffer::ConvertStringToBinary(winrt::to_hstring(id), BinaryStringEncoding::Utf8));
}

std::string decode(std::wstring_view value) {
  if (value.empty()) return {};
  if (value.size() % 2 || value.find_first_not_of(L"0123456789ABCDEFabcdef") != std::wstring_view::npos) {
    throw winrt::hresult_invalid_argument();
  }
  return winrt::to_string(CryptographicBuffer::ConvertBinaryToString(
      BinaryStringEncoding::Utf8, CryptographicBuffer::DecodeFromHexString(winrt::hstring(value))));
}

AppNotification build(const NotificationOptions& options, const std::string& id) {
  if (options.actions && options.actions->size() > 5) {
    throw std::invalid_argument("DesktopNotifications.show: Windows supports at most five actions.");
  }
  // AppNotificationButton in Windows App SDK 2.7.2 inserts labels unescaped. Build XML nodes
  // so an ampersand or apostrophe works with this runtime and stays correct on newer ones.
  winrt::Windows::Data::Xml::Dom::XmlDocument xml;
  xml.LoadXml(L"<toast><visual><binding template='ToastGeneric'/></visual><audio silent='true'/></toast>");
  const auto toast = xml.DocumentElement();
  const auto prefix = L"nitro=" + encode(id) + L".";
  toast.SetAttribute(L"launch", prefix + encode("default"));
  const auto binding = xml.SelectSingleNode(L"/toast/visual/binding");
  const auto addText = [&](const std::string& value) {
    const auto text = xml.CreateElement(L"text");
    text.AppendChild(xml.CreateTextNode(winrt::to_hstring(value)));
    binding.AppendChild(text);
  };
  addText(options.title);
  if (options.subtitle) addText(*options.subtitle);
  if (options.body) addText(*options.body);
  if (options.actions && !options.actions->empty()) {
    const auto actions = xml.CreateElement(L"actions");
    toast.AppendChild(actions);
    for (const auto& action : *options.actions) {
      const auto button = xml.CreateElement(L"action");
      button.SetAttribute(L"content", winrt::to_hstring(action.title));
      button.SetAttribute(L"arguments", prefix + encode(action.id));
      if (action.destructive.value_or(false) && AppNotificationButton::IsButtonStyleSupported()) {
        toast.SetAttribute(L"useButtonStyle", L"true");
        button.SetAttribute(L"hint-buttonStyle", L"Critical");
      }
      actions.AppendChild(button);
    }
  }
  AppNotification notification(xml.GetXml());
  notification.Group(group);
  notification.Tag(tag(id));
  return notification;
}

bool dispatch(std::wstring_view argument, bool activate) {
  constexpr std::wstring_view prefix = L"nitro=";
  if (!argument.starts_with(prefix)) return false;
  argument.remove_prefix(prefix.size());
  const auto separator = argument.find(L'.');
  if (separator == 0 || separator == std::wstring_view::npos) return false;
  try {
    clicks.push(NotificationClickEvent(decode(argument.substr(0, separator)), decode(argument.substr(separator + 1))));
  } catch (const winrt::hresult_error&) {
    // Ignore malformed activations and notifications posted by other libraries in this app.
    return false;
  }
  if (activate) HybridDesktopApp::activate();
  return true;
}

// NotificationInvoked runs on a COM thread. Only copy the activation data there. The queue and
// subscriptions belong to the UI thread, and a callback in flight must not enter a new JS runtime.
void onInvoked(const AppNotificationManager&, const AppNotificationActivatedEventArgs& args) noexcept {
  try {
    windows::enqueueOnUIThread([runtime = generation.load(), argument = args.Argument()] {
      if (manager && generation == runtime) dispatch(argument, true);
    });
  } catch (...) {
    std::fprintf(stderr, "DesktopNotifications: could not enqueue notification click.\n");
  }
}

bool ensureRegistered() noexcept {
  if (manager) return true;
  try {
    if (!AppNotificationManager::IsSupported()) return false;
    auto current = AppNotificationManager::Default();
    // The SDK chooses single- or multiple-use COM registration based on the handlers present here.
    invoked = current.NotificationInvoked(onInvoked);
    try {
      current.Register();
    } catch (...) {
      current.NotificationInvoked(invoked);
      throw;
    }
    manager = std::move(current);
    return true;
  } catch (...) {
    return false;
  }
}

NotificationPermission permission() noexcept {
  if (!ensureRegistered()) return NotificationPermission::UNAVAILABLE;
  try {
    switch (manager.Setting()) {
      case AppNotificationSetting::Enabled: return NotificationPermission::AUTHORIZED;
      case AppNotificationSetting::DisabledForApplication:
      case AppNotificationSetting::DisabledForUser:
      case AppNotificationSetting::DisabledByGroupPolicy: return NotificationPermission::DENIED;
      default: return NotificationPermission::UNAVAILABLE;
    }
  } catch (...) {
    return NotificationPermission::UNAVAILABLE;
  }
}

struct Show {
  std::string id;
  AppNotification notification;
  Promise<std::string> result;
};

// Removal is asynchronous. Preserve call order so cancel(id) cannot remove a subsequent show({id}).
using Operation = std::variant<Show, winrt::hstring>;
std::deque<Operation> operations;
bool draining = false;

winrt::fire_and_forget drain() {
  if (draining) co_return;
  draining = true;
  while (!operations.empty()) {
    auto operation = std::move(operations.front());
    operations.pop_front();
    if (auto show = std::get_if<Show>(&operation)) {
      try {
        manager.Show(show->notification);
      } catch (const winrt::hresult_error& error) {
        show->result.reject(std::make_exception_ptr(std::runtime_error("DesktopNotifications.show: " + winrt::to_string(error.message()))));
        continue;
      } catch (...) {
        show->result.reject(std::current_exception());
        continue;
      }
      show->result.resolve(std::move(show->id));
    } else {
      try {
        co_await manager.RemoveByTagAndGroupAsync(std::get<winrt::hstring>(operation), group);
      } catch (...) {
        std::fprintf(stderr, "DesktopNotifications.cancel failed (HRESULT 0x%08lx).\n", static_cast<long>(winrt::to_hresult()));
      }
    }
  }
  draining = false;
}

} // namespace

bool notifications::prepare() noexcept {
  // A normal launch can defer the SDK's persistent unpackaged registration until the first API call.
  // For a cold click, GetActivatedEventArgs waits for the COM server installed by Register().
  for (int i = 1; i < __argc; ++i) {
    if (std::wstring_view(__wargv[i]) == L"----AppNotificationActivated:") return ensureRegistered();
  }
  return true;
}

void notifications::receive(std::wstring_view argument) { dispatch(argument, true); }

void notifications::discardPending() noexcept {
  clicks.waiting.clear();
}

void notifications::teardown() noexcept {
  ++generation;
  clicks.reset();
  auto pending = std::exchange(operations, {});
  for (auto& operation : pending) {
    if (auto show = std::get_if<Show>(&operation)) {
      show->result.reject(std::make_exception_ptr(std::runtime_error("DesktopNotifications.show: the runtime stopped.")));
    }
  }
}

void notifications::shutdown() noexcept {
  if (!manager) return;
  auto current = std::exchange(manager, nullptr);
  try {
    current.Unregister();
  } catch (...) {
    std::fprintf(stderr, "DesktopNotifications: could not unregister the notification activator.\n");
  }
  current.NotificationInvoked(invoked);
}

Promise<NotificationPermission> HybridDesktopNotifications::getPermissionStatus() {
  return Promise<NotificationPermission>::resolved(permission());
}

Promise<NotificationPermission> HybridDesktopNotifications::requestPermission() {
  // Windows exposes the user's current notification settings, without an authorization prompt.
  return getPermissionStatus();
}

Promise<std::string> HybridDesktopNotifications::show(const NotificationOptions& options) try {
  const auto status = permission();
  if (status == NotificationPermission::UNAVAILABLE) {
    throw std::runtime_error("DesktopNotifications.show: notifications are unavailable.");
  }
  if (status != NotificationPermission::AUTHORIZED) {
    throw std::runtime_error("DesktopNotifications.show: notifications are disabled in Windows Settings.");
  }
  auto id = notificationId(options);
  auto notification = build(options, id);
  auto result = Promise<std::string>::pending();
  operations.emplace_back(Show{std::move(id), std::move(notification), result});
  drain();
  return result;
} catch (const winrt::hresult_error& error) {
  return Promise<std::string>::rejected(
      std::make_exception_ptr(std::runtime_error("DesktopNotifications.show: " + winrt::to_string(error.message()))));
} catch (...) {
  return Promise<std::string>::rejected(std::current_exception());
}

void HybridDesktopNotifications::cancel(const std::string& id) {
  if (id.empty() || !ensureRegistered()) return;
  operations.emplace_back(tag(id));
  drain();
}

DesktopSubscription HybridDesktopNotifications::addOnClickListener(const Callback<void(const NotificationClickEvent&)>& listener) {
  ensureRegistered();
  return clicks.add(listener);
}

std::string HybridDesktopNotifications::payloadForTesting(const NotificationOptions& options) {
  return winrt::to_string(build(options, notificationId(options)).Payload());
}

bool HybridDesktopNotifications::dispatchForTesting(const std::string& argument) {
  return dispatch(winrt::to_hstring(argument), false);
}

DesktopSubscription HybridDesktopNotifications::addListenerForTesting(const Callback<void(const NotificationClickEvent&)>& listener) {
  return clicks.add(listener);
}

} // namespace margelo::nitro::desktop
