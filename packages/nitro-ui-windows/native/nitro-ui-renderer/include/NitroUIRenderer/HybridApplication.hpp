#pragma once
#include <NitroUIRenderer/HybridApplicationStub.hpp>
#include <NitroUIRenderer/HybridContainerViewSpec.hpp>
#include <NitroUIRenderer/HybridTextInputSpec.hpp>
#include <NitroUIRenderer/HybridWindowSceneSpec.hpp>
#include <NitroUIRenderer/HybridWindowSpec.hpp>
#include <functional>
#include <memory>
#include <string>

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
  /** Box shadows (`ContainerView.setBoxShadows`) and image drop shadows (`ImageView.setDropShadows`) both draw here. */
  static bool getSupportsShadows() {
    return true;
  }

  /**
   Host side: creates the scene, asks JS for its window and shows it, unless `show` (when given) then returns false:
   the app asked to exit from inside the callback. Returns the window.
   */
  static std::shared_ptr<HybridWindowSpec> launchRootScene(const std::function<bool()>& show = nullptr);
  /** Host side: drops the JS callback and detaches the scene before the runtime goes away. */
  static void reset();
  /**
   Host side: a URL the app was asked to open, at launch or while it runs. The scene gives JS the ones that came before it
   existed as `initialURLs`, and later ones through its listeners. UI thread.
   */
  static void openURL(const std::string& url);
  /**
   Host side: what `reloadRuntime` runs, on the UI thread after the JS call returned. The host replaces the runtime
   and the root window there.
   */
  static void setReloadHandler(std::function<void()> handler);
};

} // namespace margelo::nitro::renderer
