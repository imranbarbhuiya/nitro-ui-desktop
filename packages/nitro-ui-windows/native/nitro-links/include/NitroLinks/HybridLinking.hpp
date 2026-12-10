#pragma once
#include <NitroLinks/HybridLinkingStub.hpp>
#include <string>

namespace margelo::nitro::links {

/**
 Opens URLs with the app Windows associates with their scheme, such as the browser for https: through
 `Windows.System.Launcher`, or, in an elevated process (where the launcher does not work), through `ShellExecuteEx` for
 http, https and mailto URLs only. Like macOS, file URLs are refused: use DesktopShell.openPath for files. So are
 `shell:` URLs, schemes Windows opens with system tools that can run code (`search-ms:`, `ms-msdt:` and others), and
 URLs with whitespace or control characters.
 */
class HybridLinking final : public HybridLinkingStub {
public:
  HybridLinking() = delete;
  static Promise<void> openURL(const std::string& url);
  /** Why `openURL` refuses `url` before trying to open it, or empty. Any thread. */
  static std::string refusalFor(const std::string& url);
};

} // namespace margelo::nitro::links
