#pragma once
#include <NitroUIRenderer/HybridApplicationStub.hpp>
#include <NitroUIRenderer/HybridContainerViewSpec.hpp>
#include <NitroUIRenderer/HybridTextInputSpec.hpp>
#include <NitroUIRenderer/HybridWindowSceneSpec.hpp>
#include <NitroUIRenderer/HybridWindowSpec.hpp>
#include <functional>
#include <memory>

namespace margelo::nitro::renderer {

/** Static entry points JS calls (`Application.registerRoot`, `createView`), plus the host's side of launching. */
class HybridApplication final : public HybridApplicationStub {
public:
  using RootCallback = Callback<std::shared_ptr<HybridWindowSpec>(const std::shared_ptr<HybridWindowSceneSpec>&)>;

  HybridApplication() = delete;

  static std::shared_ptr<HybridContainerViewSpec> createView();
  static std::shared_ptr<HybridTextInputSpec> createTextInput(bool multiline);
  static void registerRoot(const RootCallback& onSceneCreated);
  static void reloadRuntime();
  static bool getSupportsShadows() {
    return false;
  }

  /** Host side: creates the scene, asks JS for its window and shows it. Returns the window. */
  static std::shared_ptr<HybridWindowSpec> launchRootScene();
  /** Host side: drops the JS callback before the runtime goes away. */
  static void reset();
  /**
   Host side: what `reloadRuntime` runs, on the UI thread after the JS call returned. The host replaces the runtime
   and the root window there.
   */
  static void setReloadHandler(std::function<void()> handler);
};

} // namespace margelo::nitro::renderer
