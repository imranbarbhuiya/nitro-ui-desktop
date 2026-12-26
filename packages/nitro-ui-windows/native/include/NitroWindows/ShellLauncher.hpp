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

/** Hands a validated target to the desktop's Explorer. Call from an STA. */
void openThroughExplorer(const std::wstring& target, const std::string& description);

} // namespace margelo::nitro::windows::shell
