#pragma once

#include <string_view>

namespace margelo::nitro::desktop::notifications {

// Before GetActivatedEventArgs. Return false if a notification launch cannot receive its activation.
bool prepare() noexcept;
void receive(std::wstring_view argument);
void discardPending() noexcept;
void teardown() noexcept;
void shutdown() noexcept;

} // namespace margelo::nitro::desktop::notifications
