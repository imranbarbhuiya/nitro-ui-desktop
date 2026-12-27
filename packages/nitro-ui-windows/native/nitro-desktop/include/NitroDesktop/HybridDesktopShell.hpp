#pragma once

#include <NitroDesktop/HybridNativeDesktopShellSpec.hpp>

namespace margelo::nitro::desktop {

class HybridDesktopShell final : public HybridNativeDesktopShellSpec {
public:
  HybridDesktopShell() = delete;
  static Promise<bool> openUrl(const std::string& url);
  static Promise<bool> openPath(const std::string& path);
  static void revealInFileManager(const std::string& path);
  static Promise<std::string> moveToTrash(const std::string& path);
};

} // namespace margelo::nitro::desktop
