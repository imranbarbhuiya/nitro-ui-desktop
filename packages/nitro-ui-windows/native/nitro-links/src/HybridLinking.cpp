#include <NitroLinks/HybridLinking.hpp>
#include <NitroWindows/ShellLauncher.hpp>
#include <stdexcept>

namespace margelo::nitro::links {

namespace {
/** Linking rejects with `failure` when nothing opened. DesktopShell reports that case as false. */
Promise<void> resolveIfOpened(const Promise<bool>& launch, std::string failure) {
  auto result = Promise<void>::pending();
  launch.addOnResolvedListener([result, failure = std::move(failure)](bool opened) {
    if (opened) {
      result.resolve();
    } else {
      result.reject(std::make_exception_ptr(std::runtime_error(failure)));
    }
  });
  launch.addOnRejectedListener([result](const std::exception_ptr& error) { result.reject(std::exception_ptr(error)); });
  return result;
}
} // namespace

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
  return resolveIfOpened(windows::shell::openUrl(url, windows::shell::UrlApi::Linking), "No app could open " + url + ".");
}

Promise<bool> HybridLinking::canOpenURL(const std::string& url) {
  return windows::shell::canOpenUrl(url);
}

Promise<void> HybridLinking::openSettings() {
  return resolveIfOpened(windows::shell::openAppSettings(), "Windows Settings could not be opened.");
}

} // namespace margelo::nitro::links
