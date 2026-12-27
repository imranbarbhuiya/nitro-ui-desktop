#pragma once

// winnt.h defines DELETE, also a member of the generated MenuItemRole enum.
#pragma push_macro("DELETE")
#undef DELETE
#include <NitroDesktop/HybridNativeDesktopMenuStub.hpp>
#pragma pop_macro("DELETE")

namespace margelo::nitro::desktop {

class HybridDesktopMenu final : public HybridNativeDesktopMenuStub {
public:
  HybridDesktopMenu() = delete;
  using OnClick = Callback<void(const std::string&)>;
  static void setApplicationMenu(const std::vector<FlatMenuItem>& items, bool mergeDefaultEditMenu, const OnClick& onClick);
  static void resetApplicationMenu();
  static bool updateMenuItem(const std::string& id, const std::optional<std::string>& label,
                             const std::optional<bool>& enabled, const std::optional<bool>& checked);
  static void showContextMenu(const std::vector<FlatMenuItem>& items, double x, double y,
                              const std::optional<std::shared_ptr<renderer::HybridViewSpec>>& view, const OnClick& onClick);
  static void setDockMenu(const std::vector<FlatMenuItem>& items, const OnClick& onClick);
  static void clearDockMenu();
  /** Native self-test only. Exercise a window's command without sending keys to the desktop. */
  static bool dispatchShortcutForTesting(uint64_t window, const std::string& shortcut);
};

} // namespace margelo::nitro::desktop
