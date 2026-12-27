#include <NitroModules/WindowsUIThread.hpp>
#include <NitroUICore/AppActivity.hpp>
#include <NitroUICore/HybridApplicationLifecycle.hpp>
#include <NitroUIErrors/UncaughtErrorReporter.hpp>
#include <map>
#include <windows.h>

namespace margelo::nitro::core {

namespace {
  ApplicationState currentState() {
    switch (appActivity()) {
      case AppActivity::Active:
        return ApplicationState::ACTIVE;
      case AppActivity::Inactive:
        return ApplicationState::INACTIVE;
      case AppActivity::Background:
        return ApplicationState::BACKGROUND;
    }
  }
} // namespace

struct HybridApplicationLifecycle::Listeners {
  std::map<int, Callback<void(ApplicationState)>> callbacks;
  int nextId = 1;
  ApplicationState last = ApplicationState::BACKGROUND;
  bool emitting = false;
  std::shared_ptr<void> observation;

  void update() {
    // A listener that shows a window or a dialog changes the state while it runs: the loop below picks that up.
    if (emitting) return;
    while (!callbacks.empty()) {
      const auto next = currentState();
      if (next == last) return;
      const bool returning = last == ApplicationState::BACKGROUND && next == ApplicationState::ACTIVE;
      emit(returning ? ApplicationState::INACTIVE : next);
    }
  }

  void emit(ApplicationState state) {
    last = state;
    emitting = true;
    const auto snapshot = callbacks;
    for (const auto& [id, callback] : snapshot) {
      if (!callbacks.contains(id)) continue;
      try {
        callback.callSync(state);
      } catch (...) {
        nitroui::UncaughtErrorReporter::report(ErrorSource::UICallback, std::current_exception());
      }
    }
    emitting = false;
  }

  void clear() {
    callbacks.clear();
    observation.reset();
  }
};

HybridApplicationLifecycle::HybridApplicationLifecycle() : _listeners(std::make_shared<Listeners>()) {}

HybridApplicationLifecycle::~HybridApplicationLifecycle() {
  // The observation belongs to the UI thread; Hermes may finalize this object elsewhere.
  if (GetCurrentThreadId() == nitro::windows::uiThreadId()) {
    _listeners->clear();
  } else {
    nitro::windows::enqueueOnUIThread([listeners = std::move(_listeners)] { listeners->clear(); });
  }
}

ApplicationState HybridApplicationLifecycle::getState() {
  // A listener that reads the state while a change is reported sees the state it was called with.
  return _listeners->emitting ? _listeners->last : currentState();
}

ListenerSubscription HybridApplicationLifecycle::addOnStateChangedListener(const Callback<void(ApplicationState)>& listener) {
  if (_listeners->callbacks.empty()) {
    if (!_listeners->emitting) _listeners->last = currentState();
    std::weak_ptr<Listeners> weak = _listeners;
    _listeners->observation = observeAppActivity([weak] {
      if (auto listeners = weak.lock()) listeners->update();
    });
  }
  const int id = _listeners->nextId++;
  _listeners->callbacks.emplace(id, listener);
  std::weak_ptr<Listeners> weak = _listeners;
  return ListenerSubscription(Callback<void()>::make([weak, id] {
    auto listeners = weak.lock();
    if (listeners == nullptr) return;
    listeners->callbacks.erase(id);
    if (listeners->callbacks.empty()) listeners->observation.reset();
  }));
}

void HybridApplicationLifecycle::dispose() {
  _listeners->clear();
}

} // namespace margelo::nitro::core
