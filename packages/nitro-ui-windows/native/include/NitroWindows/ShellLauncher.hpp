#pragma once

#include <NitroModules/Promise.hpp>
#include <string>

namespace margelo::nitro::windows::shell {

// Both optional modules use the same URL checks and the same launch path when running elevated.
enum class UrlApi { Linking, DesktopShell };

std::string refusalFor(const std::string& url);
bool isElevated();
void setShellSchemeForTesting(const std::string& scheme);
Promise<bool> openUrl(const std::string& url, UrlApi api);
/** Whether `openUrl` for Linking would find an app for `url`: false for the URLs it refuses. Rejects for a string that is not a URL. */
Promise<bool> canOpenUrl(const std::string& url);
/** Opens Windows Settings: the app's own page when it is installed as a package, else the list of installed apps. */
Promise<bool> openAppSettings();

/** Hands a validated target to the desktop's Explorer. Call from an STA. */
void openThroughExplorer(const std::wstring& target, const std::string& description);

} // namespace margelo::nitro::windows::shell
