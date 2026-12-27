#pragma once

#include <NitroDesktop/HybridNativeDesktopNotificationsSpec.hpp>

namespace margelo::nitro::desktop {

class HybridDesktopNotifications final : public HybridNativeDesktopNotificationsSpec {
public:
  HybridDesktopNotifications() = delete;
  static Promise<NotificationPermission> getPermissionStatus();
  static Promise<NotificationPermission> requestPermission();
  static Promise<std::string> show(const NotificationOptions& options);
  static void cancel(const std::string& id);
  static DesktopSubscription addOnClickListener(const Callback<void(const NotificationClickEvent&)>& listener);

  /** Native self-test only. Exercise real payloads and the click queue without registering or displaying a toast. */
  static std::string payloadForTesting(const NotificationOptions& options);
  static bool dispatchForTesting(const std::string& argument);
  static DesktopSubscription addListenerForTesting(const Callback<void(const NotificationClickEvent&)>& listener);
};

} // namespace margelo::nitro::desktop
