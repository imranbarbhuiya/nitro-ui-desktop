#pragma once

#include <winrt/Microsoft.Windows.AppNotifications.h>

namespace margelo::nitro::desktop::notifications {

// Before GetActivatedEventArgs. Return false if a notification launch cannot receive its activation.
bool prepare() noexcept;
void receive(const winrt::Microsoft::Windows::AppNotifications::AppNotificationActivatedEventArgs& args);
void discardPending() noexcept;
void teardown() noexcept;
void shutdown() noexcept;

} // namespace margelo::nitro::desktop::notifications
