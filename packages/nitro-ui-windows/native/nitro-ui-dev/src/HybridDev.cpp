// nitro-ui-dev's hybrid objects: the dev client's view of the dev session and the dev UI. Debug builds only.
#include "DevHttp.hpp"
#include "DevInternal.hpp"

#include <NitroUIDev/HybridDevBundles.hpp>
#include <NitroUIDev/HybridDevErrors.hpp>
#include <NitroUIDev/HybridDevLoadingView.hpp>
#include <NitroUIDev/HybridDevMenu.hpp>
#include <NitroUIDev/HybridDevToast.hpp>

#include <stdexcept>

namespace margelo::nitro::dev {

namespace {

std::wstring wide(const std::string& text) {
  return std::wstring(winrt::to_hstring(text));
}

const Session& session(const char* method) {
  const auto& current = currentSession();
  if (!current.has_value()) {
    throw std::runtime_error(std::string("DevBundles.") + method + "() needs a runtime the dev loader started.");
  }
  return *current;
}

} // namespace

// ------------------------------------------------------------------------------------------------ DevBundles
std::string HybridDevBundles::getServerURL() {
  return session("getServerURL").serverURL;
}

std::optional<std::string> HybridDevBundles::getBundleID() {
  return session("getBundleID").bundleID;
}

bool HybridDevBundles::isOfflineBundle() {
  return session("isOfflineBundle").offline;
}

bool HybridDevBundles::hasAppBundle() {
  return session("hasAppBundle").appLoaded;
}

void HybridDevBundles::showLauncher(const Callback<void(const std::string&)>& onOpen, const std::optional<Callback<void()>>& onClose) {
  // The JS callbacks are released with the runtime (launcher::releaseJsCallbacks); the launcher calls them at most once.
  OpenHandler open = [onOpen](const std::string& url) { onOpen.callAndForget(url); };
  std::function<void()> close;
  if (onClose.has_value()) {
    close = [onClose = *onClose] { onClose.callAndForget(); };
  }
  launcher::show(std::move(open), std::move(close), true);
}

void HybridDevBundles::openAfterRestart(const std::string& url) {
  const auto valid = serverURL(url);
  if (!valid.has_value()) {
    throw std::invalid_argument("DevBundles.openAfterRestart needs an http or https server URL, got \"" + redactedServerURL(url) + "\".");
  }
  pendingServer() = *valid;
}

void HybridDevBundles::hideLauncher() {
  launcher::hide();
}

// ------------------------------------------------------------------------------------------------ DevErrors
void HybridDevErrors::setOnReload(const std::optional<Callback<void()>>& onReload) {
  errors::setReloadHandler(onReload);
}

void HybridDevErrors::configure(const std::string& url) {
  errors::configure(url);
}

void HybridDevErrors::show(const std::string& message, const std::string& title) {
  errors::show(message, title);
}

void HybridDevErrors::hide() {
  errors::hide();
}

void HybridDevErrors::showBuildError(const std::string& title, const std::string& message) {
  errors::showBuildError(message, title);
}

void HybridDevErrors::hideBuildError() {
  errors::hideBuildError();
}

// ------------------------------------------------------------------------------------------------ DevLoadingView
void HybridDevLoadingView::showReload() {
  ui::showLoading(true);
}

void HybridDevLoadingView::showRefresh() {
  ui::showLoading(false);
}

void HybridDevLoadingView::hide() {
  ui::hideLoading();
}

// ------------------------------------------------------------------------------------------------ DevMenu
void HybridDevMenu::setOnSwitchServer(const std::optional<Callback<void()>>& onSwitchServer) {
  ui::setSwitchServerHandler(onSwitchServer);
}

void HybridDevMenu::setConnected(bool isConnected) {
  ui::setConnected(isConnected);
}

void HybridDevMenu::toggle() {
  ui::toggleMenu();
}

void HybridDevMenu::hide() {
  ui::hideMenu();
}

// ------------------------------------------------------------------------------------------------ DevToast
void HybridDevToast::show(const std::string& message, const std::string& symbol, const std::optional<Callback<void()>>& onPress) {
  std::function<void()> press;
  if (onPress.has_value()) {
    press = [onPress = *onPress] { onPress.callAndForget(); };
  }
  ui::showToast(wide(message), symbol, std::move(press));
}

void HybridDevToast::hide() {
  ui::hideToast();
}

} // namespace margelo::nitro::dev
