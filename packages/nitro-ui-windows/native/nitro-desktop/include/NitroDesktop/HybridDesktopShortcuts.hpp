#pragma once

#include <NitroDesktop/HybridNativeDesktopShortcutsStub.hpp>
#include <string>

namespace margelo::nitro::desktop {

/** Global hotkeys owned by the UI thread, released when its JS runtime goes away. */
class HybridDesktopShortcuts final : public HybridNativeDesktopShortcutsStub {
public:
  HybridDesktopShortcuts() = delete;
  static std::string registerShortcut(const std::string& accelerator, const Callback<void()>& onTrigger);
  static void unregisterShortcut(const std::string& id);
  static void unregisterAll();
  static bool isRegistered(const std::string& accelerator);

  /** Native self-test only. Send the registration's WM_HOTKEY to our window without injecting keyboard input. */
  static bool dispatchShortcutForTesting(const std::string& id);
};

} // namespace margelo::nitro::desktop
