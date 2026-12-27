#include "NativeElement.hpp"
#include "NativeWindow.hpp"
#include <NitroModules/WindowsUIThread.hpp>
#include <NitroUIRenderer/HybridApplication.hpp>
#include <NitroUIRenderer/HybridWindow.hpp>
#include <NitroUIRenderer/HybridContainerView.hpp>
#include <NitroUIRenderer/HybridTextInput.hpp>
#include <NitroUIRenderer/HybridWindowScene.hpp>
#include <optional>
#include <stdexcept>
#include <utility>
#include <vector>

namespace margelo::nitro::renderer {

namespace {
  std::optional<HybridApplication::RootCallback>& rootCallback() {
    static std::optional<HybridApplication::RootCallback> callback;
    return callback;
  }
  std::function<void()>& reloadHandler() {
    static std::function<void()> handler;
    return handler;
  }
  std::shared_ptr<HybridWindowScene>& rootScene() {
    static std::shared_ptr<HybridWindowScene> scene;
    return scene;
  }
  /** URLs that arrived before the scene, for its `initialURLs`. UI thread only. */
  std::vector<std::string> pendingURLs;
  /** A reload is queued: more calls before it runs are the same reload. UI thread only. */
  bool reloadQueued = false;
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
  if (!reloadHandler()) {
    throw std::runtime_error("Application.reloadRuntime: this host cannot reload the runtime.");
  }
  if (reloadQueued) {
    return;
  }
  // JS is running: the runtime is replaced after this call returned.
  reloadQueued = true;
  if (!nitro::windows::enqueueOnUIThread([handler = reloadHandler()] {
        reloadQueued = false;
        handler();
      })) {
    reloadQueued = false;
    throw std::runtime_error("Application.reloadRuntime: the app is shutting down.");
  }
}

void HybridApplication::setReloadHandler(std::function<void()> handler) {
  reloadHandler() = std::move(handler);
}

std::shared_ptr<HybridWindowSpec> HybridApplication::launchRootScene(const std::function<bool()>& show) {
  if (!rootCallback().has_value()) {
    throw std::runtime_error("The bundle did not call registerApp() (Application.registerRoot).");
  }
  // The theme JS sees before the first window exists.
  WinContext::setDark(HybridWindow::themeOverride().value_or(systemPrefersDark()));
  auto scene = std::make_shared<HybridWindowScene>(std::exchange(pendingURLs, {}));
  rootScene() = scene;
  auto window = rootCallback()->callSync(scene);
  scene->addWindow(window);
  if (show && !show()) {
    // Not shown: it closes when the runtime that owns it is torn down.
    return window;
  }
  window->makeKeyAndVisible();
  return window;
}

void HybridApplication::reset() {
  rootCallback().reset();
  if (auto scene = std::exchange(rootScene(), nullptr)) {
    scene->detach();
  }
}

void HybridApplication::openURL(const std::string& url) {
  if (const auto scene = rootScene()) {
    scene->openURL(url);
  } else {
    pendingURLs.push_back(url);
  }
}

} // namespace margelo::nitro::renderer
