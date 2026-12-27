#pragma once

#include "WinUI.hpp"
#include <string>

#pragma push_macro("DELETE")
#undef DELETE
#include <NitroDesktop/MenuItemRole.hpp>
#pragma pop_macro("DELETE")

namespace margelo::nitro::desktop::menu {

struct RoleDefaults {
  std::string label;
  std::string shortcut;
};

RoleDefaults roleDefaults(MenuItemRole role);
void performRole(MenuItemRole role, HWND owner, const winrt::Microsoft::UI::Xaml::DependencyObject& focus);

} // namespace margelo::nitro::desktop::menu
