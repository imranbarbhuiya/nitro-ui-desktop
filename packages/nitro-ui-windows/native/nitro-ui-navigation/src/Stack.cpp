#include "NativeElement.hpp"
#include "BackInput.hpp"
#include "SheetHost.hpp"
#include <NitroUIErrors/UncaughtErrorReporter.hpp>
#include <NitroModules/WindowsUIThread.hpp>
#include <NitroUINavigation/HybridNavigationScreen.hpp>
#include <NitroUINavigation/HybridNavigationSharedElement.hpp>
#include <NitroUINavigation/HybridNavigationStack.hpp>
#include <NitroUIRenderer/HandlerOwner.hpp>
#include <NitroUIRenderer/HybridAnimator.hpp>
#include <algorithm>
#include <atomic>
#include <limits>

namespace margelo::nitro::navigation {

namespace mux = winrt::Microsoft::UI::Xaml;
namespace controls = mux::Controls;
using renderer::SheetHost;
using renderer::WinView;

namespace {

constexpr double kTransitionSeconds = 0.25;
/** How far a pushed screen slides in from, as a fraction of the content's width. */
constexpr double kSlideFraction = 0.3;
/** A shared element moves for as long as on macOS. */
constexpr double kSharedSeconds = 0.24;
/** How often, and how many times, a shared element transition looks again for a destination that is not laid out yet. */
constexpr int64_t kSharedRetryMilliseconds = 16;
constexpr int kSharedAttempts = 30;

size_t runningTransitions = 0;
size_t startedTransitions = 0;
size_t animatedTransitions = 0;
size_t sharedTransitions = 0;
size_t detachedTransitions = 0;
HybridNavigationStack::SharedTransition lastShared;

void report() {
  nitroui::UncaughtErrorReporter::report(ErrorSource::UICallback, std::current_exception());
}

constexpr wchar_t kBarMarkup[] = LR"(<Grid xmlns="http://schemas.microsoft.com/winfx/2006/xaml/presentation"
      xmlns:x="http://schemas.microsoft.com/winfx/2006/xaml" Height="48" Padding="4,0,16,0">
  <Grid.ColumnDefinitions>
    <ColumnDefinition Width="Auto"/>
    <ColumnDefinition Width="*"/>
  </Grid.ColumnDefinitions>
  <Button x:Name="Back" Width="40" Height="36" Padding="0" Background="Transparent" BorderThickness="0"
          AutomationProperties.Name="Back" ToolTipService.ToolTip="Back" Visibility="Collapsed">
    <FontIcon x:Name="BackIcon" FontFamily="{ThemeResource SymbolThemeFontFamily}" Glyph="&#xE72B;" FontSize="14" MirroredWhenRightToLeft="True"/>
  </Button>
  <TextBlock x:Name="Title" Grid.Column="1" VerticalAlignment="Center" Margin="12,0,0,0" FontSize="16" FontWeight="SemiBold"
             TextTrimming="CharacterEllipsis" AutomationProperties.HeadingLevel="Level1"/>
</Grid>)";

/** The navigation bar, the transition and the handlers, released with the view's XAML on the UI thread. */
struct StackNative {
  controls::Grid outer{nullptr};
  controls::Grid bar{nullptr};
  controls::Button back{nullptr};
  controls::TextBlock title{nullptr};
  controls::Primitives::ButtonBase::Click_revoker backClicked;
  mux::FrameworkElement::SizeChanged_revoker contentSizeChanged;
  mux::UIElement::KeyDown_revoker keyDown;
  mux::FrameworkElement::Loaded_revoker loaded;
  mux::FrameworkElement::Unloaded_revoker unloaded;
  /** The boxed PointerPressed handler, added for handled presses too. */
  winrt::Windows::Foundation::IInspectable pointerPressed{nullptr};
  winrt::Microsoft::UI::Dispatching::DispatcherQueueTimer timer{nullptr};
  /** Which transition the timer belongs to: a tick queued before it was stopped does not end the next one. */
  uint64_t transition = 0;
  /** The screens a running transition moves: the one coming in and the one going out (removed at the end if it left). */
  mux::FrameworkElement incoming{nullptr};
  mux::FrameworkElement outgoing{nullptr};
  /**
   The screen going out, alive until the transition ends: JS may drop it (a pop) and the runtime finalize it within the
   transition, which would clear its panel mid-slide. Its parent link is weak, so this holds no cycle.
   */
  std::shared_ptr<HybridNavigationScreen> outgoingScreen;
  /** The screen that slides, its own opacity and translation (put back at the end), and its animations. */
  mux::FrameworkElement moving{nullptr};
  double movingOpacity = 1;
  winrt::Windows::Foundation::Numerics::float3 movingTranslation{};
  winrt::Microsoft::UI::Composition::CompositionAnimation slide{nullptr};
  winrt::Microsoft::UI::Composition::CompositionAnimation fade{nullptr};
  /**
   A shared element transition: the destination's element, waiting to be laid out (`sharedAttempts` looks so far) and
   then moving from `sharedFrom`, and its own values, put back at the end.
   */
  mux::FrameworkElement sharedTarget{nullptr};
  winrt::Windows::Foundation::Rect sharedFrom{};
  int sharedAttempts = 0;
  bool sharedMoving = false;
  double targetOpacity = 1;
  winrt::Windows::Foundation::Numerics::float3 targetTranslation{};
  winrt::Windows::Foundation::Numerics::float3 targetScale{1, 1, 1};
  winrt::Windows::Foundation::Numerics::float3 targetCenter{};
  winrt::Microsoft::UI::Composition::CompositionAnimation sharedMove{nullptr};
  winrt::Microsoft::UI::Composition::CompositionAnimation sharedScale{nullptr};
  /** The element that had focus in a card when it went under a pushed one, focused again when the card comes back. */
  std::vector<std::pair<winrt::weak_ref<mux::UIElement>, winrt::weak_ref<mux::DependencyObject>>> rememberedFocus;
  /** Cleared by `~HybridNavigationStack` (any thread), so handlers stop reaching the view. */
  renderer::HandlerOwner<HybridNavigationStack> owner;

  ~StackNative() {
    if (timer != nullptr) {
      timer.Stop();
      --runningTransitions;
    }
    if (outer != nullptr && pointerPressed != nullptr) {
      outer.RemoveHandler(mux::UIElement::PointerPressedEvent(), pointerPressed);
    }
  }
};

StackNative& stackNative(renderer::NativeElement& native) {
  return *std::static_pointer_cast<StackNative>(native.extension);
}

/** `element`'s bounds in `to`, empty if it is not laid out. */
winrt::Windows::Foundation::Rect boundsIn(const mux::FrameworkElement& element, const mux::UIElement& to) {
  const auto width = static_cast<float>(element.ActualWidth());
  const auto height = static_cast<float>(element.ActualHeight());
  if (width <= 0.5f || height <= 0.5f) {
    return {};
  }
  return element.TransformToVisual(to).TransformBounds({0, 0, width, height});
}

HybridNavigationStack::SharedTransition::Box box(const winrt::Windows::Foundation::Rect& rect) {
  return {rect.X, rect.Y, rect.Width, rect.Height};
}

/** The element of the shared element `id` on `screen`, if it is shown (as macOS: hidden ones do not take part). */
mux::FrameworkElement sharedElement(HybridNavigationScreen& screen, const std::string& id) {
  auto* found = HybridNavigationSharedElement::find(screen, id);
  if (found == nullptr) {
    return nullptr;
  }
  auto element = found->native().element.try_as<mux::FrameworkElement>();
  if (element == nullptr || element.Visibility() != mux::Visibility::Visible) {
    return nullptr;
  }
  return element;
}

bool contains(const std::vector<std::shared_ptr<HybridNavigationScreen>>& list, const std::shared_ptr<HybridNavigationScreen>& screen) {
  return std::find(list.begin(), list.end(), screen) != list.end();
}

bool within(mux::DependencyObject node, const mux::DependencyObject& ancestor) {
  for (; node != nullptr; node = mux::Media::VisualTreeHelper::GetParent(node)) {
    if (node == ancestor) {
      return true;
    }
  }
  return false;
}

/** Where keyboard focus is in a stack: the card it is in (or the bar), and the element. */
struct FocusSpot {
  mux::UIElement card{nullptr};
  bool inBar = false;
  mux::DependencyObject element{nullptr};
};

FocusSpot focusSpot(renderer::NativeElement& native) {
  auto& state = stackNative(native);
  auto root = native.element.XamlRoot();
  auto focused = root == nullptr ? nullptr : mux::Input::FocusManager::GetFocusedElement(root).try_as<mux::DependencyObject>();
  if (focused == nullptr) {
    return {};
  }
  mux::DependencyObject child = focused;
  for (auto node = focused; node != nullptr; node = mux::Media::VisualTreeHelper::GetParent(node)) {
    if (node == native.panel) {
      return {child.try_as<mux::UIElement>(), false, focused};
    }
    if (node == state.bar) {
      return {nullptr, true, focused};
    }
    if (node == native.element) {
      return {};
    }
    child = node;
  }
  return {};
}

/** Focus into the top card: the element it had when it went under, its Back button, or its first focusable element. */
void focusTop(HybridNavigationStack& stack) {
  auto& native = stack.native();
  auto& state = stackNative(native);
  const auto cards = stack.cards();
  if (cards.empty()) {
    return;
  }
  const auto top = cards.back()->native().element;
  std::erase_if(state.rememberedFocus, [](const auto& entry) { return entry.first.get() == nullptr || entry.second.get() == nullptr; });
  for (auto it = state.rememberedFocus.begin(); it != state.rememberedFocus.end(); ++it) {
    if (it->first.get() == top) {
      auto element = it->second.get().try_as<mux::UIElement>();
      state.rememberedFocus.erase(it);
      if (element != nullptr && within(element, top) && element.Focus(mux::FocusState::Programmatic)) {
        return;
      }
      break;
    }
  }
  if (state.bar.Visibility() == mux::Visibility::Visible && state.back.Visibility() == mux::Visibility::Visible &&
      state.back.Focus(mux::FocusState::Programmatic)) {
    return;
  }
  if (auto first = mux::Input::FocusManager::FindFirstFocusableElement(top).try_as<mux::UIElement>()) {
    first.Focus(mux::FocusState::Programmatic);
  }
}

/**
 After the cards or the bar changed: focus that was at `spot` and is going away (in a card no longer on top, or on a Back
 button now hidden) moves to the top card, rather than out of the stack where the back keys do nothing.
 */
void keepFocus(HybridNavigationStack& stack, const FocusSpot& spot) {
  if (spot.element == nullptr) {
    return;
  }
  auto& native = stack.native();
  auto& state = stackNative(native);
  const auto cards = stack.cards();
  const auto top = cards.empty() ? nullptr : cards.back()->native().element;
  if (spot.card != nullptr) {
    if (spot.card == top) {
      return;
    }
    // Under a pushed card: its focus comes back with it.
    if (std::any_of(cards.begin(), cards.end(), [&](const auto& screen) { return screen->native().element == spot.card; })) {
      std::erase_if(state.rememberedFocus, [&](const auto& entry) { return entry.first.get() == spot.card || entry.first.get() == nullptr; });
      state.rememberedFocus.emplace_back(winrt::make_weak(spot.card), winrt::make_weak(spot.element));
    }
  } else if (!spot.inBar || (state.back.Visibility() == mux::Visibility::Visible && state.bar.Visibility() == mux::Visibility::Visible)) {
    return;
  }
  focusTop(stack);
}

} // namespace

HybridNavigationStack::HybridNavigationStack() : WinView(Kind::Container), _listeners(std::make_shared<std::map<int, Callback<void(double)>>>()) {
  auto state = std::make_shared<StackNative>();
  state->owner.set(this);
  auto panel = _native->panel;
  setFillsAvailableSize(true);

  controls::Grid outer;
  controls::RowDefinition barRow;
  barRow.Height(mux::GridLengthHelper::Auto());
  controls::RowDefinition contentRow;
  contentRow.Height(mux::GridLengthHelper::FromValueAndType(1, mux::GridUnitType::Star));
  outer.RowDefinitions().Append(barRow);
  outer.RowDefinitions().Append(contentRow);

  auto bar = mux::Markup::XamlReader::Load(kBarMarkup).as<controls::Grid>();
  bar.Visibility(mux::Visibility::Collapsed);
  controls::Grid::SetRow(bar, 0);
  outer.Children().Append(bar);
  panel.HorizontalAlignment(mux::HorizontalAlignment::Stretch);
  panel.VerticalAlignment(mux::VerticalAlignment::Stretch);
  controls::Grid::SetRow(panel, 1);
  outer.Children().Append(panel);
  outer.HorizontalAlignment(mux::HorizontalAlignment::Left);
  outer.VerticalAlignment(mux::VerticalAlignment::Top);

  state->outer = outer;
  state->bar = bar;
  state->back = bar.FindName(L"Back").as<controls::Button>();
  state->title = bar.FindName(L"Title").as<controls::TextBlock>();
  auto* raw = state.get();
  state->backClicked = state->back.Click(winrt::auto_revoke, [raw](auto&&, auto&&) {
    if (auto self = raw->owner.lock()) {
      try {
        self->goBack();
      } catch (...) {
        report();
      }
    }
  });
  state->contentSizeChanged = panel.SizeChanged(winrt::auto_revoke, [raw](auto&&, mux::SizeChangedEventArgs const& args) {
    if (auto self = raw->owner.lock()) {
      self->contentSizeChanged(args.NewSize().Width, args.NewSize().Height);
    }
  });
  // Alt+Left and the Back key while focus is in the stack; an inner stack takes them first.
  state->keyDown = outer.KeyDown(winrt::auto_revoke, [raw](auto&&, mux::Input::KeyRoutedEventArgs const& args) {
    using winrt::Windows::System::VirtualKey;
    auto self = raw->owner.lock();
    if (self == nullptr || args.Handled()) {
      return;
    }
    // Once per press: a held key's repeats do not pop again.
    const bool back = !args.KeyStatus().WasKeyDown && (args.Key() == VirtualKey::GoBack || (args.Key() == VirtualKey::Left && altDown()));
    try {
      if (back && self->goBack()) {
        args.Handled(true);
      }
    } catch (...) {
      report();
    }
  });
  // The mouse's back button, also over views that handle presses themselves; once per press (BackInput.hpp).
  state->pointerPressed = winrt::box_value(mux::Input::PointerEventHandler([raw](winrt::Windows::Foundation::IInspectable const& sender,
                                                                mux::Input::PointerRoutedEventArgs const& args) {
    auto self = raw->owner.lock();
    if (self == nullptr) {
      return;
    }
    try {
      const auto element = sender.as<mux::UIElement>();
      if (MouseBack::untaken(args, element) && self->goBack()) {
        MouseBack::take(args, element);
      }
    } catch (...) {
      report();
    }
  }));
  outer.AddHandler(mux::UIElement::PointerPressedEvent(), state->pointerPressed, true);
  // Sheets need the window: modal screens added before the stack was shown open once it is.
  state->loaded = outer.Loaded(winrt::auto_revoke, [raw](auto&&, auto&&) {
    if (auto self = raw->owner.lock()) {
      try {
        self->updateModals();
      } catch (...) {
        report();
      }
    }
  });
  // Out of the window, such as when the controller it is in is dismissed, its sheets close with it (as UIKit dismisses
  // what a dismissed controller presented). Moving it unloads and loads it again: only if it is still out afterwards.
  // Loaded opens them again.
  state->unloaded = outer.Unloaded(winrt::auto_revoke, [raw](auto&&, auto&&) {
    auto owner = raw->owner.lock();
    if (owner == nullptr) {
      return;
    }
    std::weak_ptr<HybridNavigationStack> weak = owner;
    winrt::Microsoft::UI::Dispatching::DispatcherQueue::GetForCurrentThread().TryEnqueue([weak] {
      auto self = weak.lock();
      if (self == nullptr || SheetHost::inWindow(self->_native->element)) {
        return;
      }
      try {
        self->closeModals(0, false);
      } catch (...) {
        report();
      }
    });
  });
  _native->element = outer;
  _native->surface = outer;
  _native->extension = state;
  setUsesSystemBackground(true);
}

HybridNavigationStack::~HybridNavigationStack() {
  // Any thread, before ~WinView hands the XAML to the UI thread: handlers stop reaching this object. The sheets go to the
  // UI thread with their own deleter.
  if (_native != nullptr && _native->extension != nullptr) {
    std::static_pointer_cast<StackNative>(_native->extension)->owner.clear();
  }
}

void HybridNavigationStack::attachTo(const std::shared_ptr<renderer::HybridViewControllerSpec>&) {
  // The stack lives in the parent controller's view tree already.
  _attached = true;
  updateModals();
}

void HybridNavigationStack::removeFromParent() {
  // The sheets close unless the stack is attached again first (React running the effect again), so they do not close
  // and open again.
  _attached = false;
  std::weak_ptr<HybridNavigationStack> weak = std::dynamic_pointer_cast<HybridNavigationStack>(shared_from_this());
  winrt::Microsoft::UI::Dispatching::DispatcherQueue::GetForCurrentThread().TryEnqueue([weak] {
    if (auto self = weak.lock(); self != nullptr && !self->_attached) {
      try {
        self->closeModals(0, false);
      } catch (...) {
        report();
      }
    }
  });
}

ListenerSubscription HybridNavigationStack::addOnPopListener(const Callback<void(double)>& listener) {
  const int id = _nextListener++;
  _listeners->insert_or_assign(id, listener);
  std::weak_ptr<std::map<int, Callback<void(double)>>> weak = _listeners;
  return ListenerSubscription(Callback<void()>::make([weak, id] {
    if (auto listeners = weak.lock()) {
      listeners->erase(id);
    }
  }));
}

std::vector<std::shared_ptr<HybridNavigationScreen>> HybridNavigationStack::screens() const {
  std::vector<std::shared_ptr<HybridNavigationScreen>> result;
  for (const auto& child : children()) {
    if (auto screen = std::dynamic_pointer_cast<HybridNavigationScreen>(child)) {
      result.push_back(screen);
    }
  }
  return result;
}

std::vector<std::shared_ptr<HybridNavigationScreen>> HybridNavigationStack::cards() const {
  const auto all = screens();
  std::vector<std::shared_ptr<HybridNavigationScreen>> result;
  for (size_t index = 0; index < all.size(); ++index) {
    // The first screen is a card whatever its presentation, as on iOS.
    const bool popped = std::any_of(_popped.begin(), _popped.end(), [&](const auto& weak) { return weak.lock() == all[index]; });
    if ((index == 0 || all[index]->getPresentation() == ScreenPresentation::CARD) && !popped) {
      result.push_back(all[index]);
    }
  }
  return result;
}

std::vector<std::shared_ptr<HybridNavigationScreen>> HybridNavigationStack::openModals() const {
  std::vector<std::shared_ptr<HybridNavigationScreen>> result;
  for (const auto& modal : _modals) {
    if (auto screen = modal.screen.lock(); screen != nullptr && modal.sheet->isOpen()) {
      result.push_back(screen);
    }
  }
  return result;
}

bool HybridNavigationStack::transitioning() const {
  return stackNative(*_native).timer != nullptr;
}

HybridNavigationStack::TransitionStats HybridNavigationStack::transitionStats() {
  return {startedTransitions, animatedTransitions, runningTransitions, sharedTransitions, detachedTransitions};
}

HybridNavigationStack::SharedTransition HybridNavigationStack::lastSharedTransition() {
  return lastShared;
}

void HybridNavigationStack::childrenChanged() {
  // JS's list is the truth again: the screens popped natively that it removed are gone from it. When it removed none of
  // them, JS kept them and they show again. Two quick backs pop two screens, which JS may remove one commit at a time.
  const auto all = screens();
  const size_t before = _popped.size();
  std::erase_if(_popped, [&](const auto& weak) {
    auto screen = weak.lock();
    return screen == nullptr || std::find(all.begin(), all.end(), screen) == all.end();
  });
  if (_popped.size() == before) {
    _popped.clear();
  }
  scheduleUpdate();
}

void HybridNavigationStack::scheduleUpdate() {
  // Once React's commit is done: a replace removes one screen and adds another, one transition and not a pop and a push.
  if (_updateScheduled) {
    return;
  }
  _updateScheduled = true;
  std::weak_ptr<HybridNavigationStack> weak = std::dynamic_pointer_cast<HybridNavigationStack>(shared_from_this());
  winrt::Microsoft::UI::Dispatching::DispatcherQueue::GetForCurrentThread().TryEnqueue([weak] {
    if (auto self = weak.lock()) {
      self->_updateScheduled = false;
      try {
        self->update(true);
      } catch (const winrt::hresult_error& e) {
        report();
      } catch (const std::exception& e) {
        report();
      } catch (...) {
        report();
      }
    }
  });
}

void HybridNavigationStack::removeChildElement(uint32_t, WinView& child) {
  // A card leaving is taken out by updateCards (after its transition), a modal screen by closing its sheet. A screen
  // still in the content area that is no longer a card of this stack goes now.
  auto& state = stackNative(*_native);
  const auto element = child.native().element;
  uint32_t index = 0;
  if (!_native->panel.Children().IndexOf(element, index)) {
    return;
  }
  const auto current = cards();
  const bool stillCard = std::any_of(current.begin(), current.end(), [&](const auto& screen) { return screen->native().element == element; });
  // The top card stays for its transition out (childrenChanged starts it), alive until the scheduled update moves it:
  // also one still sliding in, popped by JS during its push.
  const bool leavingTop = SheetHost::inWindow(_native->element) && !_placed.empty() && _placed.back().lock().get() == &child;
  if (!stillCard && leavingTop) {
    if (auto screen = std::dynamic_pointer_cast<HybridNavigationScreen>(child.sharedView())) {
      _leaving.push_back(std::move(screen));
    }
  }
  // A card a running transition moves is taken out when it ends.
  if (element == state.outgoing || element == state.incoming) {
    return;
  }
  if (!stillCard && !leavingTop) {
    _native->panel.Children().RemoveAt(index);
  }
}

void HybridNavigationStack::screenMetadataChanged() {
  scheduleUpdate();
}

void HybridNavigationStack::update(bool animated) {
  const auto spot = focusSpot(*_native);
  updateCards(animated);
  updateModals();
  updateBar();
  keepFocus(*this, spot);
}

bool HybridNavigationStack::placedAre(const std::vector<std::shared_ptr<HybridNavigationScreen>>& desired) const {
  if (_placed.size() != desired.size()) {
    return false;
  }
  for (size_t index = 0; index < desired.size(); ++index) {
    if (_placed[index].lock() != desired[index]) {
      return false;
    }
  }
  return true;
}

void HybridNavigationStack::updateCards(bool animated) {
  // Alive for this update (the transition holds the card's element from here on).
  const auto kept = std::move(_leaving);
  _leaving.clear();
  auto& state = stackNative(*_native);
  auto panel = _native->panel;
  const auto desired = cards();
  if (state.timer != nullptr && placedAre(desired)) {
    // The running transition has the cards in an order of its own, put right when it ends.
    for (const auto& screen : desired) {
      screen->controller()->setSize(_contentWidth, _contentHeight);
    }
    return;
  }
  if (state.timer != nullptr) {
    // A pop or replace while a transition runs: that one ends where it was going first, so this one starts from there and
    // moves the card that leaves (rather than placing the cards at once, which would take it out unanimated).
    endTransition();
  }
  std::shared_ptr<HybridNavigationScreen> previousTop;
  for (auto it = _placed.rbegin(); it != _placed.rend() && previousTop == nullptr; ++it) {
    previousTop = it->lock();
  }
  const auto newTop = desired.empty() ? nullptr : desired.back();
  const bool leaving = previousTop != nullptr && !contains(desired, previousTop);
  // Transitions need the window (sizes, the compositor); without it the stack changes at once.
  animated = animated && SheetHost::inWindow(_native->element);

  // The cards in the content area in stack order; the one leaving stays above them until its transition ends.
  auto children = panel.Children();
  for (int32_t index = static_cast<int32_t>(children.Size()) - 1; index >= 0; --index) {
    const auto element = children.GetAt(static_cast<uint32_t>(index));
    const bool wanted = std::any_of(desired.begin(), desired.end(), [&](const auto& screen) { return screen->native().element == element; }) ||
                        element == state.outgoing || (leaving && animated && newTop != nullptr && element == previousTop->native().element);
    if (!wanted) {
      children.RemoveAt(static_cast<uint32_t>(index));
    }
  }
  uint32_t position = 0;
  for (const auto& screen : desired) {
    const auto element = screen->native().element;
    uint32_t index = 0;
    if (children.IndexOf(element, index)) {
      if (index != position) {
        children.Move(index, position);
      }
    } else {
      // From a sheet, when its presentation changed from modal. The sheet set its size.
      if (auto parent = mux::Media::VisualTreeHelper::GetParent(element).try_as<controls::Panel>()) {
        uint32_t at = 0;
        if (parent.Children().IndexOf(element, at)) {
          parent.Children().RemoveAt(at);
        }
        element.Width(std::numeric_limits<double>::quiet_NaN());
        element.Height(std::numeric_limits<double>::quiet_NaN());
      }
      children.InsertAt(position, element);
    }
    ++position;
    screen->controller()->setSize(_contentWidth, _contentHeight);
  }

  const auto previous = std::move(_placed);
  _placed.clear();
  for (const auto& screen : desired) {
    _placed.push_back(screen);
  }

  if (animated && previousTop != nullptr && newTop != nullptr && previousTop != newTop) {
    // A pop when the old top left and the new top was placed below it; a push otherwise, also a replace (the old top
    // left, the new one is new), where the old top goes when the new one has slid in.
    const bool pop = leaving && std::any_of(previous.begin(), previous.end(), [&](const auto& weak) { return weak.lock() == newTop; });
    startTransition(newTop, previousTop, !pop);
    if (leaving) {
      state.outgoing = previousTop->native().element;
      state.outgoingScreen = previousTop;
    }
    return;
  }
  if (state.timer == nullptr) {
    for (const auto& screen : desired) {
      screen->native().element.Visibility(screen == newTop ? mux::Visibility::Visible : mux::Visibility::Collapsed);
    }
  }
}

void HybridNavigationStack::startTransition(const std::shared_ptr<HybridNavigationScreen>& incoming,
                                            const std::shared_ptr<HybridNavigationScreen>& outgoing, bool push) {
  // Without placing the cards: that would take out the card this transition moves.
  endTransition();
  auto& state = stackNative(*_native);
  const auto in = incoming->native().element;
  const auto out = outgoing->native().element;
  in.Visibility(mux::Visibility::Visible);
  out.Visibility(mux::Visibility::Visible);
  auto children = _native->panel.Children();
  uint32_t inIndex = 0;
  uint32_t outIndex = 0;
  if (children.IndexOf(in, inIndex) && children.IndexOf(out, outIndex)) {
    // A pushed screen slides in above the one it covers; a popped one slides out above the one it uncovers.
    if (push && outIndex > inIndex) {
      children.Move(outIndex, inIndex);
    } else if (!push && outIndex < inIndex) {
      children.Move(outIndex, children.Size() - 1);
    }
  } else {
    ++detachedTransitions;
  }
  std::weak_ptr<HybridNavigationStack> weak = std::dynamic_pointer_cast<HybridNavigationStack>(shared_from_this());
  const uint64_t transition = ++state.transition;
  const bool animate = renderer::HybridAnimator::animationsEnabled() && _contentWidth > 0;
  ++startedTransitions;
  animatedTransitions += animate ? 1 : 0;
  state.incoming = in;
  state.outgoing = push ? nullptr : out;
  state.outgoingScreen = push ? nullptr : outgoing;

  // A shared element transition, as on macOS: the screens change at once and the shared view moves from where it was
  // on the screen that goes to where it is on the one that comes. The pushed screen's ID selects it, also on the way back.
  const auto sharedId = push ? incoming->getSharedElementId() : outgoing->getSharedElementId();
  if (animate && sharedId.has_value() && !sharedId->empty()) {
    const auto source = sharedElement(*outgoing, *sharedId);
    const auto target = sharedElement(*incoming, *sharedId);
    const auto from = source != nullptr ? boundsIn(source, _native->panel) : winrt::Windows::Foundation::Rect{};
    if (target != nullptr && from.Width > 0) {
      out.Visibility(mux::Visibility::Collapsed);
      ++sharedTransitions;
      lastShared = {*sharedId, box(from), {}, false};
      state.sharedTarget = target;
      state.sharedFrom = from;
      state.sharedAttempts = 0;
      state.targetOpacity = target.Opacity();
      state.targetTranslation = target.Translation();
      state.targetScale = target.Scale();
      state.targetCenter = target.CenterPoint();
      // Not shown in place before it moves.
      target.Opacity(0);
      state.timer = winrt::Microsoft::UI::Dispatching::DispatcherQueue::GetForCurrentThread().CreateTimer();
      // Through a weak reference: a stack out of the tree may be finalized on another thread meanwhile.
      state.timer.Tick([weak, transition](auto&&, auto&&) {
        auto self = weak.lock();
        if (self == nullptr) {
          return;
        }
        auto& state = stackNative(*self->_native);
        if (state.transition != transition) {
          return;
        }
        try {
          if (state.sharedMoving || !self->startSharedMove()) {
            if (state.sharedMoving || ++state.sharedAttempts >= kSharedAttempts) {
              self->finishTransition();
            }
          }
        } catch (...) {
          report();
        }
      });
      ++runningTransitions;
      _native->panel.UpdateLayout();
      if (!startSharedMove()) {
        // The incoming screen lays its shared element out on a later pass.
        state.timer.Interval(std::chrono::milliseconds(kSharedRetryMilliseconds));
        state.timer.IsRepeating(true);
        state.timer.Start();
      }
      return;
    }
  }

  if (animate) {
    // The screen coming in (pushed) or going out (popped) slides along the trailing edge and fades; the other stays.
    // The final values are set at once; the animations show the way there on top of them. Its own opacity and
    // translation (JS's) are where a pushed one arrives, and are put back on a popped one at the end.
    auto moving = push ? in : out;
    const float distance = static_cast<float>(_contentWidth * kSlideFraction);
    const auto own = moving.Translation();
    const auto ownOpacity = static_cast<float>(moving.Opacity());
    state.movingOpacity = moving.Opacity();
    state.movingTranslation = own;
    const winrt::Windows::Foundation::Numerics::float3 away{own.x + distance, own.y, own.z};
    moving.Translation(push ? own : away);
    moving.Opacity(push ? ownOpacity : 0.0);
    const auto compositor = mux::Media::CompositionTarget::GetCompositorForCurrentThread();
    const auto ease = compositor.CreateCubicBezierEasingFunction({0.1f, 0.9f}, {0.2f, 1.0f});
    const auto duration = winrt::Windows::Foundation::TimeSpan(static_cast<int64_t>(kTransitionSeconds * 10'000'000));
    auto slide = compositor.CreateVector3KeyFrameAnimation();
    slide.InsertKeyFrame(0, push ? away : own);
    slide.InsertKeyFrame(1, push ? own : away, ease);
    slide.Duration(duration);
    slide.Target(L"Translation");
    auto fade = compositor.CreateScalarKeyFrameAnimation();
    fade.InsertKeyFrame(0, push ? 0.0f : ownOpacity);
    fade.InsertKeyFrame(1, push ? ownOpacity : 0.0f, ease);
    fade.Duration(duration);
    fade.Target(L"Opacity");
    moving.StartAnimation(slide);
    moving.StartAnimation(fade);
    state.moving = moving;
    state.slide = slide;
    state.fade = fade;
  }
  state.timer = winrt::Microsoft::UI::Dispatching::DispatcherQueue::GetForCurrentThread().CreateTimer();
  state.timer.Interval(std::chrono::milliseconds(animate ? static_cast<int64_t>(kTransitionSeconds * 1000) : 0));
  state.timer.IsRepeating(false);
  state.timer.Tick([weak, transition](auto&&, auto&&) {
    auto self = weak.lock();
    if (self == nullptr || stackNative(*self->_native).transition != transition) {
      return;
    }
    try {
      self->finishTransition();
    } catch (...) {
      report();
    }
  });
  ++runningTransitions;
  state.timer.Start();
}

bool HybridNavigationStack::startSharedMove() {
  auto& state = stackNative(*_native);
  const auto target = state.sharedTarget;
  const auto to = boundsIn(target, _native->panel);
  if (to.Width <= 0) {
    return false;
  }
  lastShared.to = box(to);
  lastShared.moved = true;
  const auto from = state.sharedFrom;
  const auto compositor = mux::Media::CompositionTarget::GetCompositorForCurrentThread();
  const auto ease = compositor.CreateCubicBezierEasingFunction({0.42f, 0.0f}, {0.58f, 1.0f});
  const auto duration = winrt::Windows::Foundation::TimeSpan(static_cast<int64_t>(kSharedSeconds * 10'000'000));
  // Scaled from its top leading corner, which starts where the source's was; its own values are the final ones.
  target.CenterPoint({0, 0, 0});
  target.Opacity(state.targetOpacity);
  auto move = compositor.CreateVector3KeyFrameAnimation();
  move.InsertKeyFrame(0, {state.targetTranslation.x + from.X - to.X, state.targetTranslation.y + from.Y - to.Y, state.targetTranslation.z});
  move.InsertKeyFrame(1, state.targetTranslation, ease);
  move.Duration(duration);
  move.Target(L"Translation");
  auto scale = compositor.CreateVector3KeyFrameAnimation();
  scale.InsertKeyFrame(0, {state.targetScale.x * from.Width / to.Width, state.targetScale.y * from.Height / to.Height, state.targetScale.z});
  scale.InsertKeyFrame(1, state.targetScale, ease);
  scale.Duration(duration);
  scale.Target(L"Scale");
  target.StartAnimation(move);
  target.StartAnimation(scale);
  state.sharedMove = move;
  state.sharedScale = scale;
  state.sharedMoving = true;
  state.timer.Stop();
  state.timer.Interval(std::chrono::milliseconds(static_cast<int64_t>(kSharedSeconds * 1000)));
  state.timer.IsRepeating(false);
  state.timer.Start();
  return true;
}

void HybridNavigationStack::finishTransition() {
  const auto spot = focusSpot(*_native);
  if (!endTransition()) {
    return;
  }
  // Back in stack order, the top shown and the rest collapsed. A card JS took out meanwhile, whose update is still
  // scheduled, slides out now rather than going at once.
  updateCards(_updateScheduled && !_leaving.empty());
  keepFocus(*this, spot);
}

bool HybridNavigationStack::endTransition() {
  auto& state = stackNative(*_native);
  if (state.timer == nullptr) {
    return false;
  }
  state.timer.Stop();
  state.timer = nullptr;
  ++state.transition;
  --runningTransitions;
  if (state.sharedTarget != nullptr) {
    if (state.sharedMove != nullptr) {
      state.sharedTarget.StopAnimation(state.sharedMove);
      state.sharedTarget.StopAnimation(state.sharedScale);
    }
    state.sharedTarget.Translation(state.targetTranslation);
    state.sharedTarget.Scale(state.targetScale);
    state.sharedTarget.CenterPoint(state.targetCenter);
    state.sharedTarget.Opacity(state.targetOpacity);
  }
  state.sharedTarget = nullptr;
  state.sharedMove = nullptr;
  state.sharedScale = nullptr;
  state.sharedMoving = false;
  if (state.moving != nullptr) {
    state.moving.StopAnimation(state.slide);
    state.moving.StopAnimation(state.fade);
    // At rest again with its own values, whether it stays (pushed) or is kept below (popped, if JS keeps it).
    state.moving.Translation(state.movingTranslation);
    state.moving.Opacity(state.movingOpacity);
  }
  state.moving = nullptr;
  state.slide = nullptr;
  state.fade = nullptr;
  auto outgoing = state.outgoing;
  // Released when this returns, after its element left the content area.
  const auto outgoingScreen = std::move(state.outgoingScreen);
  state.outgoingScreen = nullptr;
  state.incoming = nullptr;
  state.outgoing = nullptr;
  // The screen that went out leaves the content area if it is no longer a card, and is kept (collapsed) otherwise.
  const auto current = cards();
  if (outgoing != nullptr) {
    const bool stillCard = std::any_of(current.begin(), current.end(), [&](const auto& screen) { return screen->native().element == outgoing; });
    uint32_t index = 0;
    if (!stillCard && _native->panel.Children().IndexOf(outgoing, index)) {
      _native->panel.Children().RemoveAt(index);
    }
  }
  return true;
}

bool HybridNavigationStack::goBack() {
  // Not under a sheet: what it covers is out of reach (a present()ed controller's, or a split's inspector).
  if (!_modals.empty() || SheetHost::covered(_native->element)) {
    return false;
  }
  // A transition still running ends first (a second back during a pop), so the cards are where they were going.
  finishTransition();
  const auto current = cards();
  if (current.size() < 2) {
    return false;
  }
  const auto spot = focusSpot(*_native);
  const auto top = current.back();
  // Popped here first, as iOS pops before telling JS; JS then removes the screen.
  _popped.push_back(top);
  // The top card is placed unless an update is pending (JS pushed it in the commit just made): then it just goes.
  const bool placed = !_placed.empty() && _placed.back().lock() == top;
  if (placed) {
    _placed.pop_back();
  }
  if (placed && SheetHost::inWindow(_native->element)) {
    startTransition(current[current.size() - 2], top, false);
  } else {
    updateCards(false);
  }
  updateBar();
  keepFocus(*this, spot);
  notifyPop(1);
  return true;
}

void HybridNavigationStack::updateModals() {
  const auto all = screens();
  std::vector<std::shared_ptr<HybridNavigationScreen>> desired;
  for (size_t index = 1; index < all.size(); ++index) {
    if (all[index]->getPresentation() == ScreenPresentation::MODAL) {
      desired.push_back(all[index]);
    }
  }
  size_t kept = 0;
  while (kept < _modals.size() && kept < desired.size() && _modals[kept].screen.lock() == desired[kept]) {
    ++kept;
  }
  closeModals(kept, true);
  for (size_t index = 0; index < kept; ++index) {
    const auto& screen = desired[index];
    renderer::SheetOptions options{screen->getTitle().value_or(""), screen->getHeaderShown(), screen->getHeaderTintColor(), screen->sheetDetent(),
                                   screen->getSheetGrabberVisible().value_or(false), screen->getSheetCornerRadius()};
    options.detents = screen->sheetDetents();
    _modals[index].sheet->setOptions(options);
  }
  if (!SheetHost::inWindow(_native->element)) {
    return;
  }
  std::weak_ptr<HybridNavigationStack> weakStack = std::dynamic_pointer_cast<HybridNavigationStack>(shared_from_this());
  for (size_t index = kept; index < desired.size(); ++index) {
    const auto& screen = desired[index];
    auto sheet = SheetHost::create(_native->element);
    if (sheet == nullptr) {
      return;
    }
    renderer::SheetOptions options{screen->getTitle().value_or(""), screen->getHeaderShown(), screen->getHeaderTintColor(), screen->sheetDetent(),
                                   screen->getSheetGrabberVisible().value_or(false), screen->getSheetCornerRadius()};
    options.detents = screen->sheetDetents();
    sheet->setOptions(options);
    std::weak_ptr<HybridNavigationScreen> weakScreen = screen;
    sheet->setOnDismissRequest([weakStack, weakScreen] {
      auto stack = weakStack.lock();
      auto dismissed = weakScreen.lock();
      if (stack != nullptr && dismissed != nullptr) {
        stack->userDismissedModal(dismissed);
      }
    });
    _modals.push_back({screen, sheet});
    sheet->show(
        screen->native().element,
        [weakScreen](double width, double height) {
          if (auto shown = weakScreen.lock()) {
            shown->controller()->setSize(width, height);
          }
        },
        true, nullptr);
  }
}

void HybridNavigationStack::closeModals(size_t keep, bool animated) {
  while (_modals.size() > keep) {
    auto sheet = std::move(_modals.back().sheet);
    // Its screen too, if JS still has it: collected during the close, it would clear the panel the sheet still shows
    // sliding out.
    auto screen = _modals.back().screen.lock();
    _modals.pop_back();
    // The sheet stays alive until it has closed.
    sheet->close(animated, [sheet, screen] {});
  }
}

void HybridNavigationStack::userDismissedModal(const std::shared_ptr<HybridNavigationScreen>& screen) {
  const auto all = screens();
  const auto modalIt = std::find_if(_modals.begin(), _modals.end(), [&](const Modal& modal) { return modal.screen.lock() == screen; });
  const auto screenIt = std::find(all.begin(), all.end(), screen);
  if (modalIt == _modals.end() || screenIt == all.end()) {
    return;
  }
  // The sheet and every sheet above it close; JS hears how many screens that took off the stack and removes them.
  closeModals(static_cast<size_t>(modalIt - _modals.begin()), true);
  notifyPop(static_cast<size_t>(all.end() - screenIt));
}

void HybridNavigationStack::updateBar() {
  auto& state = stackNative(*_native);
  const auto current = cards();
  const auto top = current.empty() ? nullptr : current.back();
  const bool shown = top != nullptr && top->getHeaderShown();
  state.bar.Visibility(shown ? mux::Visibility::Visible : mux::Visibility::Collapsed);
  state.back.Visibility(current.size() > 1 ? mux::Visibility::Visible : mux::Visibility::Collapsed);
  state.title.Text(renderer::toHString(top == nullptr ? std::string() : top->getTitle().value_or("")));
  if (const auto tint = top == nullptr ? std::nullopt : top->getHeaderTintColor()) {
    const auto brush = renderer::toBrush(*tint);
    state.title.Foreground(brush);
    state.back.Foreground(brush);
  } else {
    state.title.ClearValue(controls::TextBlock::ForegroundProperty());
    state.back.ClearValue(controls::Control::ForegroundProperty());
  }
}

void HybridNavigationStack::contentSizeChanged(double width, double height) {
  _contentWidth = width;
  _contentHeight = height;
  for (const auto& screen : cards()) {
    screen->controller()->setSize(width, height);
  }
}

void HybridNavigationStack::notifyPop(size_t count) {
  if (count == 0) {
    return;
  }
  auto listeners = *_listeners;
  for (auto& [id, listener] : listeners) {
    try {
      listener.callSync(static_cast<double>(count));
    } catch (...) {
      report();
    }
  }
}

} // namespace margelo::nitro::navigation
