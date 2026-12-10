#pragma once
#include <NitroLinks/HybridLinkingStub.hpp>
#include <string>

namespace margelo::nitro::links {

/**
 Opens URLs with the app Windows associates with their scheme (`Windows.System.Launcher`, or `ShellExecuteW` when the
 launcher is unavailable), such as the browser for https. Like macOS, file URLs are refused (and `shell:` ones): use
 DesktopShell.openPath for files.
 */
class HybridLinking final : public HybridLinkingStub {
public:
  HybridLinking() = delete;
  static Promise<void> openURL(const std::string& url);
  /** Why `openURL` refuses `url` without trying to open it (no scheme, `file:`, `shell:`), or empty. Any thread. */
  static std::string refusalFor(const std::string& url);
};

} // namespace margelo::nitro::links
