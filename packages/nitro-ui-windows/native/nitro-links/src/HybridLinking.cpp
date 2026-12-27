#include <NitroLinks/HybridLinking.hpp>
#include <NitroWindows/ShellLauncher.hpp>
#include <stdexcept>

namespace margelo::nitro::links {

std::string HybridLinking::refusalFor(const std::string& url) {
  return windows::shell::refusalFor(url);
}

bool HybridLinking::isElevated() {
  return windows::shell::isElevated();
}

void HybridLinking::setShellSchemeForTesting(const std::string& scheme) {
  windows::shell::setShellSchemeForTesting(scheme);
}

Promise<void> HybridLinking::openURL(const std::string& url) {
  const auto launch = windows::shell::openUrl(url, windows::shell::UrlApi::Linking);
  // Linking rejects when there is no handler. DesktopShell reports that case as false.
  auto result = Promise<void>::pending();
  launch.addOnResolvedListener([result, url](bool opened) {
    if (opened) {
      result.resolve();
    } else {
      result.reject(std::make_exception_ptr(std::runtime_error("No app could open " + url + ".")));
    }
  });
  launch.addOnRejectedListener([result](const std::exception_ptr& error) { result.reject(std::exception_ptr(error)); });
  return result;
}

Promise<bool> HybridLinking::canOpenURL(const std::string& url) {
  return windows::shell::canOpenUrl(url);
}

Promise<void> HybridLinking::openSettings() {
  auto result = Promise<void>::pending();
  const auto launch = windows::shell::openAppSettings();
  launch.addOnResolvedListener([result](bool opened) {
    if (opened) {
      result.resolve();
    } else {
      result.reject(std::make_exception_ptr(std::runtime_error("Windows Settings could not be opened.")));
    }
  });
  launch.addOnRejectedListener([result](const std::exception_ptr& error) { result.reject(std::exception_ptr(error)); });
  return result;
}

} // namespace margelo::nitro::links
