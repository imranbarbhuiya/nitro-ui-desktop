#include "NativeElement.hpp"
#include <NitroModules/GlobalErrorHandler.hpp>
#include <NitroUIRenderer/HybridViewController.hpp>

namespace margelo::nitro::renderer {

HybridViewController::HybridViewController()
    : _view(std::make_shared<HybridContainerView>()), _sizeListeners(std::make_shared<std::map<int, Callback<void(const Size&)>>>()) {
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
ListenerSubscription HybridViewController::addOnKeyPressedListener(const std::string&, const std::vector<ModifierKey>&, const Callback<void()>&) {
  windows::notImplemented("ViewController.addOnKeyPressedListener");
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
