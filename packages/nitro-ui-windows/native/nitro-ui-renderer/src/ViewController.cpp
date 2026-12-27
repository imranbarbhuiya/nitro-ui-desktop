#include "NativeElement.hpp"
#include <NitroUIErrors/UncaughtErrorReporter.hpp>
#include "NativeWindow.hpp"
#include "SheetHost.hpp"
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
  // As a sheet on macOS is its own key window: while one is open, only the controllers in it hear keys.
  const int top = SheetHost::topLayer(window.native().host);
  std::vector<std::pair<int, std::shared_ptr<HybridViewController>>> shown;
  for (const auto& weak : keyControllers()) {
    auto controller = weak.lock();
    if (controller == nullptr || controller->_keyListeners->empty()) {
      continue;
    }
    const auto element = controller->shownView()->native().element;
    if (element.XamlRoot() != xamlRoot) {
      continue;
    }
    const int layer = SheetHost::sheetLayer(element);
    if (layer < top) {
      continue;
    }
    if (const auto depth = shownDepth(element)) {
      shown.emplace_back(layer * 1'000'000 + *depth, controller);
    }
  }
  // The topmost sheet's controllers first (its content is not deeper in the tree than the screen below it), then the
  // deepest.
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
        nitroui::UncaughtErrorReporter::report(ErrorSource::UICallback, std::current_exception());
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
      nitroui::UncaughtErrorReporter::report(ErrorSource::UICallback, std::current_exception());
    }
  }
}

// ------------------------------------------------------------------------------------------- present and dismiss
namespace {

HybridViewController::CompletionStats completionCounts;

/** Runs a JS completion once (a second call does nothing), reporting what it throws. */
std::function<void()> settle(const Callback<void()>& completion) {
  ++completionCounts.requested;
  auto ran = std::make_shared<bool>(false);
  return [completion, ran] {
    if (*ran) {
      ++completionCounts.repeated;
      return;
    }
    *ran = true;
    ++completionCounts.run;
    try {
      completion.callSync();
    } catch (...) {
      nitroui::UncaughtErrorReporter::report(ErrorSource::UICallback, std::current_exception());
    }
  };
}

} // namespace

std::shared_ptr<WinView> HybridViewController::shownView() const {
  if (auto shown = _shownAs.lock()) {
    return shown;
  }
  return _view;
}

HybridViewController::CompletionStats HybridViewController::completionStats() {
  return completionCounts;
}

void HybridViewController::present(const std::shared_ptr<HybridViewControllerSpec>& other, bool animated, const Callback<void()>& completion) {
  auto presented = std::dynamic_pointer_cast<HybridViewController>(other);
  if (presented == nullptr) {
    throw std::invalid_argument("ViewController.present needs a ViewController created on Windows.");
  }
  auto self = std::dynamic_pointer_cast<HybridViewController>(shared_from_this());
  if (presented == self) {
    throw std::invalid_argument("A view controller cannot present itself.");
  }
  // One whose sheet is still closing (dismissed just now) finishes closing first, so it can be presented again at once.
  // This one's own sheet too, if it is closing: its view is still in the window until then, so a sheet would open from
  // a controller about to leave it, stay open when it has, and be out of reach once JS lets go of this one. Finished, the
  // view is out of the window and the presenter check below throws. Before anything is checked or picked: the close's
  // completion is JS, which may present or dismiss, and everything below reads the links it can change.
  SheetHost::finishClosing(presented->_view->native().element);
  SheetHost::finishClosing(self->_view->native().element);
  if (presented->_sheet != nullptr || presented->_presenting.lock() != nullptr) {
    throw std::invalid_argument("The view controller is already presented.");
  }
  // As the macOS port does: on top of what this controller presents already.
  auto presenter = self;
  while (presenter->_presented != nullptr) {
    presenter = presenter->_presented;
  }
  if (presenter == presented) {
    throw std::invalid_argument("The view controller is already presented.");
  }
  // A controller shown already (a window's root controller, a screen's): a sheet would take its view from where it is,
  // and the two controllers would present each other.
  if (mux::Media::VisualTreeHelper::GetParent(presented->shownView()->native().element) != nullptr) {
    throw std::invalid_argument("The view controller is already shown.");
  }
  const auto content = presented->_view->native().element;
  auto sheet = SheetHost::create(presenter->shownView()->native().element);
  if (sheet == nullptr) {
    throw std::logic_error("ViewController.present needs the presenting view controller to be shown in a window.");
  }
  const auto scale = presenter->shownView()->displayScale();
  if (presented->_view->displayScale() != scale) {
    // Re-presenting at the same size on another monitor won't trigger the size listener.
    presented->_view->setDisplayScale(scale);
    presented->_view->invalidateLayout();
  }
  std::weak_ptr<HybridViewController> weakPresented = presented;
  // Escape, a click outside or the Close button: the user dismissed it, as a swipe down does on iOS.
  sheet->setOnDismissRequest([weakPresented] {
    if (auto controller = weakPresented.lock()) {
      if (auto presenting = controller->_presenting.lock()) {
        closeChain(controller, true, nullptr);
      }
    }
  });
  presented->_sheet = sheet;
  presented->_presenting = presenter;
  presenter->_presented = presented;
  try {
    sheet->show(
        content,
        [weakPresented](double width, double height) {
          if (auto controller = weakPresented.lock()) {
            controller->setSize(width, height);
          }
        },
        animated, settle(completion));
  } catch (...) {
    // Not presented after all: the links go, and the completion (which never runs) is not counted as taken.
    presented->_sheet = nullptr;
    presented->_presenting.reset();
    presenter->_presented = nullptr;
    --completionCounts.requested;
    sheet->close(false, nullptr);
    throw;
  }
}

void HybridViewController::dismiss(bool animated, const Callback<void()>& completion) {
  auto self = std::dynamic_pointer_cast<HybridViewController>(shared_from_this());
  // As UIKit: the controller this one presents (and everything above it), or else this one, if it is presented.
  auto bottom = _presented != nullptr ? _presented : (_presenting.lock() != nullptr ? self : nullptr);
  if (bottom == nullptr) {
    settle(completion)();
    return;
  }
  closeChain(bottom, animated, settle(completion));
}

void HybridViewController::closeChain(const std::shared_ptr<HybridViewController>& bottom, bool animated, std::function<void()> done) {
  std::vector<std::shared_ptr<HybridViewController>> chain;
  for (auto controller = bottom; controller != nullptr; controller = controller->_presented) {
    chain.push_back(controller);
  }
  // Unlinked now: a present from the presenter while the sheet closes starts a new chain.
  if (auto presenter = bottom->_presenting.lock(); presenter != nullptr && presenter->_presented == bottom) {
    presenter->_presented = nullptr;
  }
  for (const auto& controller : chain) {
    controller->_presenting.reset();
    controller->_presented = nullptr;
  }
  // The sheets above the bottom one go at once; the bottom one animates (as UIKit animates only one), then `done`.
  for (auto it = chain.rbegin(); it != chain.rend(); ++it) {
    auto sheet = std::move((*it)->_sheet);
    (*it)->_sheet = nullptr;
    if (sheet == nullptr) {
      continue;
    }
    const bool isBottom = *it == bottom;
    // The sheet stays alive until it is closed.
    // The controller too: collected during the close, it would clear the panel the sheet still shows sliding out.
    sheet->close(isBottom && animated, [sheet, controller = *it, done = isBottom ? done : nullptr] {
      if (done) {
        done();
      }
    });
  }
}

} // namespace margelo::nitro::renderer
