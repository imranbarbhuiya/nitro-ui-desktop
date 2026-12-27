#include "NativeWindow.hpp"
#include <NitroUICore/AppActivity.hpp>
#include <NitroUIErrors/UncaughtErrorReporter.hpp>
#include <NitroUIRenderer/HybridWindow.hpp>
#include <NitroUIRenderer/HybridWindowScene.hpp>
#include <algorithm>

namespace margelo::nitro::renderer {

namespace {

template <typename Listeners, typename Argument>
ListenerSubscription addListener(const std::shared_ptr<Listeners>& listeners, int id, const Callback<void(Argument)>& listener) {
  listeners->emplace(id, listener);
  std::weak_ptr<Listeners> weak = listeners;
  return ListenerSubscription(Callback<void()>::make([weak, id] {
    if (auto current = weak.lock()) {
      current->erase(id);
    }
  }));
}

template <typename Listeners, typename Argument>
void emit(const std::shared_ptr<Listeners>& listeners, const Argument& argument) {
  // A listener may remove itself or add another one.
  const auto snapshot = *listeners;
  for (const auto& [id, listener] : snapshot) {
    if (!listeners->contains(id)) {
      continue;
    }
    try {
      listener.callSync(argument);
    } catch (...) {
      nitroui::UncaughtErrorReporter::report(ErrorSource::UICallback, std::current_exception());
    }
  }
}

} // namespace

HybridWindowScene::HybridWindowScene(std::vector<std::string> initialURLs)
    : _initialURLs(std::move(initialURLs)), _urlListeners(std::make_shared<Listeners<const std::string&>>()),
      _stateListeners(std::make_shared<Listeners<SceneActivationState>>()) {}

std::vector<std::shared_ptr<HybridWindowSpec>> HybridWindowScene::getWindows() {
  std::vector<std::shared_ptr<HybridWindowSpec>> result;
  for (auto& weak : _windows) {
    if (auto window = weak.lock()) {
      result.push_back(window);
    }
  }
  return result;
}

ListenerSubscription HybridWindowScene::addOnOpenURLListener(const Callback<void(const std::string&)>& listener) {
  return addListener(_urlListeners, _nextListener++, listener);
}

ListenerSubscription HybridWindowScene::addOnActivationStateChangedListener(const Callback<void(SceneActivationState)>& listener) {
  return addListener(_stateListeners, _nextListener++, listener);
}

void HybridWindowScene::addWindow(const std::shared_ptr<HybridWindowSpec>& window) {
  _windows.push_back(window);
  if (_observation == nullptr && !_detached) {
    std::weak_ptr<HybridWindowScene> weak = std::dynamic_pointer_cast<HybridWindowScene>(shared_from_this());
    _observation = core::observeAppActivity([weak] {
      if (auto self = weak.lock()) {
        self->updateState();
      }
    });
  }
}

void HybridWindowScene::openURL(const std::string& url) {
  emit(_urlListeners, url);
}

void HybridWindowScene::detach() {
  if (_detached) {
    return;
  }
  _detached = true;
  _observation.reset();
  setState(SceneActivationState::UNATTACHED);
  _urlListeners->clear();
  _stateListeners->clear();
  _windows.clear();
}

void HybridWindowScene::updateState() {
  // A listener that shows a window or a dialog changes the state while it runs: the loop below picks that up.
  if (_detached || _updating) {
    return;
  }
  _updating = true;
  for (;;) {
    auto activity = core::AppActivity::Background;
    for (const auto& weak : _windows) {
      const auto window = std::dynamic_pointer_cast<HybridWindow>(weak.lock());
      if (window == nullptr || window->native().closed) {
        continue;
      }
      activity = std::min(activity, core::windowActivity(window->native().hwnd));
    }
    SceneActivationState next = SceneActivationState::BACKGROUND;
    if (activity == core::AppActivity::Active) {
      // iOS always passes through `foreground-inactive` on the way back.
      next = _state == SceneActivationState::BACKGROUND ? SceneActivationState::FOREGROUND_INACTIVE : SceneActivationState::FOREGROUND_ACTIVE;
    } else if (activity == core::AppActivity::Inactive) {
      next = SceneActivationState::FOREGROUND_INACTIVE;
    }
    if (next == _state || _detached) {
      break;
    }
    setState(next);
  }
  _updating = false;
}

void HybridWindowScene::setState(SceneActivationState state) {
  if (state == _state) {
    return;
  }
  _state = state;
  emit(_stateListeners, state);
}

} // namespace margelo::nitro::renderer
