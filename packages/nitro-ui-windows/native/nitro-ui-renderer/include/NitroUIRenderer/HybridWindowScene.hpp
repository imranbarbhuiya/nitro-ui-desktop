#pragma once
#include <NitroUIRenderer/HybridWindowSceneStub.hpp>
#include <NitroUIRenderer/HybridWindowSpec.hpp>
#include <map>
#include <memory>
#include <string>
#include <vector>

namespace margelo::nitro::renderer {

/**
 The scene `Application.registerRoot` hands to JS. One per launch; it lists the windows created for it, follows the
 most active of them, and passes on the URLs the app is asked to open.
 */
class HybridWindowScene final : public HybridWindowSceneStub {
public:
  explicit HybridWindowScene(std::vector<std::string> initialURLs = {});

  std::vector<std::shared_ptr<HybridWindowSpec>> getWindows() override;
  std::vector<std::string> getInitialURLs() override {
    return _initialURLs;
  }
  ListenerSubscription addOnOpenURLListener(const Callback<void(const std::string&)>& listener) override;
  SceneActivationState getActivationState() override {
    return _state;
  }
  ListenerSubscription addOnActivationStateChangedListener(const Callback<void(SceneActivationState)>& listener) override;

  void addWindow(const std::shared_ptr<HybridWindowSpec>& window);
  /** Passes a URL the app was asked to open to JS. UI thread. */
  void openURL(const std::string& url);
  /** Reports the scene as gone and drops its listeners, before the runtime they belong to goes. UI thread. */
  void detach();

private:
  template <typename... Args>
  using Listeners = std::map<int, Callback<void(Args...)>>;

  void updateState();
  void setState(SceneActivationState state);

  std::vector<std::string> _initialURLs;
  std::vector<std::weak_ptr<HybridWindowSpec>> _windows;
  std::shared_ptr<Listeners<const std::string&>> _urlListeners;
  std::shared_ptr<Listeners<SceneActivationState>> _stateListeners;
  /** Set until `detach`. The window isn't on screen while JS creates it, as on iOS. */
  SceneActivationState _state = SceneActivationState::FOREGROUND_INACTIVE;
  std::shared_ptr<void> _observation;
  bool _detached = false;
  bool _updating = false;
  int _nextListener = 1;
};

} // namespace margelo::nitro::renderer
