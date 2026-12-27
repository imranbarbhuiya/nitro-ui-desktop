#pragma once
#include <NitroLinks/HybridLinkingStub.hpp>
#include <string>

namespace margelo::nitro::links {

/**
 Opens URLs with the app Windows associates with their scheme, such as the browser for https, through
 `Windows.System.Launcher`. An elevated process (where the launcher does not work) opens only http, https and mailto URLs,
 through Explorer, so that the browser or mail client runs with Explorer's token rather than elevated. It refuses when
 Explorer is not running or its desktop is not up (as while a first sign-in's setup screens are shown), saying which, and
 resolves once Explorer has the URL, without knowing whether an app opened it.

 Like macOS, file URLs are refused: use DesktopShell.openPath for files. So are `shell:` URLs, schemes Windows opens with
 system tools that can run code (`search-ms:`, `ms-msdt:`, `ms-appinstaller:` and others), mailto: URLs that attach
 files, URLs with whitespace, control characters or a raw `"`, and URLs over 32 KB. The list of schemes is best effort:
 an app that opens URLs from untrusted input should check them against the schemes it expects first.
 */
class HybridLinking final : public HybridLinkingStub {
public:
  HybridLinking() = delete;
  static Promise<void> openURL(const std::string& url);
  /** Whether an app opens `url` with `openURL`; false for the URLs `openURL` refuses. */
  static Promise<bool> canOpenURL(const std::string& url);
  /** Opens the app's page in Windows Settings when it is installed as a package, else the list of installed apps. */
  static Promise<void> openSettings();
  /** Why `openURL` refuses `url` before trying to open it, or empty. Any thread. */
  static std::string refusalFor(const std::string& url);
  /** Whether this process runs elevated, so that `openURL` opens through Explorer. Any thread. */
  static bool isElevated();
  /**
   For tests, from native code only (neither JS nor the environment reaches it): makes `openURL` take the elevated path,
   through Explorer, even when the process is not elevated, and lets that path open `scheme` URLs too. Empty turns it off.
   */
  static void setShellSchemeForTesting(const std::string& scheme);
};

} // namespace margelo::nitro::links
