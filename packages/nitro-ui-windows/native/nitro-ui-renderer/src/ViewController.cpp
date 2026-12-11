#include "NativeElement.hpp"
#include <NitroModules/GlobalErrorHandler.hpp>
#include "NativeWindow.hpp"
#include <NitroUIRenderer/HybridViewController.hpp>
#include <NitroUIRenderer/HybridWindow.hpp>
#include <algorithm>
#include <cctype>

namespace margelo::nitro::renderer {

HybridViewController::HybridViewController()
    : _view(std::make_shared<HybridContainerView>()), _sizeListeners(std::make_shared<std::map<int, Callback<void(const Size&)>>>()),
      _keyListeners(std::make_shared<std::map<int, KeyListener>>()) {
  _view->setFillsAvailableSize(true);
}

std::shared_ptr<HybridViewSpec> HybridViewController::getView() {
  return _view;
}

static ListenerSubscription noopSubscription() {
  return ListenerSubscription(Callback<void()>::make([] {}));
}

// No software keyboard and no safe area insets on Windows: the values never change.
ListenerSubscription HybridViewController::addOnKeyboardInsetChangedListener(const Callback<void(double)>&) {
  return noopSubscription();
}
ListenerSubscription HybridViewController::addOnSafeAreaInsetsChangedListener(const Callback<void(const EdgeInsets&)>&) {
  return noopSubscription();
}
namespace {

/** Controllers that have had key listeners. UI thread. */
std::vector<std::weak_ptr<HybridViewController>>& keyControllers() {
  static std::vector<std::weak_ptr<HybridViewController>> controllers;
  return controllers;
}

/** Whether `element` is in the visual tree and neither it nor an ancestor is collapsed; its depth when it is. */
std::optional<int> shownDepth(const mux::UIElement& element) {
  if (element == nullptr || element.XamlRoot() == nullptr) {
    return std::nullopt;
  }
  int depth = 0;
  for (mux::DependencyObject node = element; node != nullptr; node = mux::Media::VisualTreeHelper::GetParent(node)) {
    if (auto ui = node.try_as<mux::UIElement>(); ui != nullptr && ui.Visibility() == mux::Visibility::Collapsed) {
      return std::nullopt;
    }
    ++depth;
  }
  return depth;
}

} // namespace

ListenerSubscription HybridViewController::addOnKeyPressedListener(const std::string& key, const std::vector<ModifierKey>& modifiers,
                                                                   const Callback<void()>& onPress) {
  // Names match case-insensitively, as on macOS. Command shortcuts use Ctrl on Windows, so `command` and `control` both
  // mean the Ctrl key.
  std::string name = key;
  std::transform(name.begin(), name.end(), name.begin(), [](unsigned char c) { return static_cast<char>(std::tolower(c)); });
  uint8_t mask = 0;
  for (const auto modifier : modifiers) {
    switch (modifier) {
      case ModifierKey::COMMAND:
      case ModifierKey::CONTROL:
        mask |= kControl;
        break;
      case ModifierKey::ALTERNATE:
        mask |= kAlt;
        break;
      case ModifierKey::SHIFT:
        mask |= kShift;
        break;
    }
  }
  const int id = _nextListener++;
  _keyListeners->insert_or_assign(id, KeyListener{name, mask, onPress});
  auto self = std::dynamic_pointer_cast<HybridViewController>(shared_from_this());
  auto& controllers = keyControllers();
  std::erase_if(controllers, [](const auto& weak) { return weak.expired(); });
  if (std::none_of(controllers.begin(), controllers.end(), [&](const auto& weak) { return weak.lock() == self; })) {
    controllers.push_back(self);
  }
  std::weak_ptr<std::map<int, KeyListener>> weak = _keyListeners;
  return ListenerSubscription(Callback<void()>::make([weak, id] {
    if (auto listeners = weak.lock()) {
      listeners->erase(id);
    }
  }));
}

bool HybridViewController::dispatchKey(HybridWindow& window, const std::string& key, uint8_t modifiers) {
  const auto xamlRoot = window.native().host.XamlRoot();
  std::vector<std::pair<int, std::shared_ptr<HybridViewController>>> shown;
  for (const auto& weak : keyControllers()) {
    auto controller = weak.lock();
    if (controller == nullptr || controller->_keyListeners->empty()) {
      continue;
    }
    const auto& element = controller->_view->native().element;
    if (element.XamlRoot() != xamlRoot) {
      continue;
    }
    if (const auto depth = shownDepth(element)) {
      shown.emplace_back(*depth, controller);
    }
  }
  std::stable_sort(shown.begin(), shown.end(), [](const auto& a, const auto& b) { return a.first > b.first; });
  for (const auto& [depth, controller] : shown) {
    std::vector<Callback<void()>> matching;
    for (const auto& [id, listener] : *controller->_keyListeners) {
      if (listener.key == key && listener.modifiers == modifiers) {
        matching.push_back(listener.onPress);
      }
    }
    if (matching.empty()) {
      continue;
    }
    for (const auto& onPress : matching) {
      try {
        onPress.callSync();
      } catch (...) {
        GlobalErrorHandler::reportError(ErrorSource::UICallback, std::current_exception());
      }
    }
    return true;
  }
  return false;
}

ListenerSubscription HybridViewController::addOnSizeChangedListener(const Callback<void(const Size&)>& listener) {
  const int id = _nextListener++;
  _sizeListeners->insert_or_assign(id, listener);
  std::weak_ptr<std::map<int, Callback<void(const Size&)>>> weak = _sizeListeners;
  return ListenerSubscription(Callback<void()>::make([weak, id] {
    if (auto listeners = weak.lock()) {
      listeners->erase(id);
    }
  }));
}

void HybridViewController::setSize(double width, double height) {
  const auto& frame = _view->frame();
  if (frame.width == width && frame.height == height) {
    return;
  }
  _view->applyLayoutFrame(0, 0, width, height);
  notifySizeChanged();
}

void HybridViewController::notifySizeChanged() {
  const auto& frame = _view->frame();
  const Size size(frame.width, frame.height);
  auto listeners = *_sizeListeners;
  for (auto& [id, listener] : listeners) {
    try {
      listener.callSync(size);
    } catch (...) {
      GlobalErrorHandler::reportError(ErrorSource::UICallback, std::current_exception());
    }
  }
}

} // namespace margelo::nitro::renderer
