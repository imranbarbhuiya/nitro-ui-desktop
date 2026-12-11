#include "NativeElement.hpp"
#include "NativeWindow.hpp"
#include <NitroUIRenderer/HybridApplication.hpp>
#include <NitroUIRenderer/HybridWindow.hpp>
#include <NitroUIRenderer/HybridContainerView.hpp>
#include <NitroUIRenderer/HybridTextInput.hpp>
#include <NitroUIRenderer/HybridWindowScene.hpp>
#include <optional>
#include <stdexcept>

namespace margelo::nitro::renderer {

namespace {
  std::optional<HybridApplication::RootCallback>& rootCallback() {
    static std::optional<HybridApplication::RootCallback> callback;
    return callback;
  }
} // namespace

std::shared_ptr<HybridContainerViewSpec> HybridApplication::createView() {
  return std::make_shared<HybridContainerView>();
}

std::shared_ptr<HybridTextInputSpec> HybridApplication::createTextInput(bool multiline) {
  return std::make_shared<HybridTextInput>(multiline);
}

void HybridApplication::registerRoot(const RootCallback& onSceneCreated) {
  rootCallback() = onSceneCreated;
}

void HybridApplication::reloadRuntime() {
  windows::notImplemented("Application.reloadRuntime");
}

std::shared_ptr<HybridWindowSpec> HybridApplication::launchRootScene() {
  if (!rootCallback().has_value()) {
    throw std::runtime_error("The bundle did not call registerApp() (Application.registerRoot).");
  }
  // The theme JS sees before the first window exists.
  WinContext::setDark(HybridWindow::themeOverride().value_or(systemPrefersDark()));
  auto scene = std::make_shared<HybridWindowScene>();
  auto window = rootCallback()->callSync(scene);
  scene->addWindow(window);
  window->makeKeyAndVisible();
  return window;
}

void HybridApplication::reset() {
  rootCallback().reset();
}

} // namespace margelo::nitro::renderer
