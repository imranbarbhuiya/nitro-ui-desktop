#include "SheetHost.hpp"
#include "NativeElement.hpp"
#include "OverlayLayers.hpp"
#include <NitroModules/GlobalErrorHandler.hpp>
#include <NitroModules/WindowsUIThread.hpp>
#include <NitroUIRenderer/HybridAnimator.hpp>
#include <NitroUIRenderer/WinView.hpp>
#include <algorithm>
#include <cmath>
#include <limits>
#include <mutex>

namespace margelo::nitro::renderer {

namespace controls = mux::Controls;

namespace {

/**
 Sheets open or closing, in the order they opened. UI thread. Read through copies: a `lock()` can make a loop the last
 owner of a sheet (the finalizer thread let go of the rest meanwhile), whose destructor then takes it out of this list.
 */
std::vector<std::weak_ptr<SheetHost>>& sheets() {
  static std::vector<std::weak_ptr<SheetHost>> list;
  return list;
}

size_t runningTransitions = 0;
size_t animatingTransitions = 0;

constexpr double kOpenSeconds = 0.25;
constexpr double kCloseSeconds = 0.2;
/** A large sheet leaves this much of the window above it, as an iOS page sheet does. */
constexpr double kTopGap = 24;
/** The widest a sheet gets, about an iPad form sheet. */
constexpr double kMaxWidth = 720;
/** The sheet's border (kMarkup's BorderThickness), on every side but the bottom. */
constexpr double kBorderWidth = 1;

void report() {
  GlobalErrorHandler::reportError(ErrorSource::UICallback, std::current_exception());
}

void ensureTeardownHook() {
  static std::once_flag once;
  std::call_once(once, [] { nitro::windows::addRuntimeTeardownHook([] { SheetHost::finishAllTransitions(); }); });
}

constexpr wchar_t kMarkup[] = LR"(<Grid xmlns="http://schemas.microsoft.com/winfx/2006/xaml/presentation"
      xmlns:x="http://schemas.microsoft.com/winfx/2006/xaml" HorizontalAlignment="Left" VerticalAlignment="Top">
  <Border x:Name="Dim" Background="{ThemeResource SmokeFillColorDefaultBrush}"/>
  <Grid x:Name="Sheet" HorizontalAlignment="Center" VerticalAlignment="Bottom" IsTabStop="True" TabFocusNavigation="Cycle"
        UseSystemFocusVisuals="False" Background="{ThemeResource SolidBackgroundFillColorBaseBrush}"
        BorderBrush="{ThemeResource SurfaceStrokeColorDefaultBrush}" BorderThickness="1,1,1,0">
    <Grid.RowDefinitions>
      <RowDefinition Height="Auto"/>
      <RowDefinition Height="Auto"/>
      <RowDefinition Height="*"/>
    </Grid.RowDefinitions>
    <Border x:Name="Grabber" Width="36" Height="5" CornerRadius="2.5" Margin="0,6,0,0" HorizontalAlignment="Center"
            Background="{ThemeResource ControlStrongFillColorDefaultBrush}" Visibility="Collapsed"/>
    <Grid x:Name="Header" Grid.Row="1" Height="48" Padding="16,0,8,0" Visibility="Collapsed">
      <TextBlock x:Name="Title" VerticalAlignment="Center" Margin="0,0,48,0" FontWeight="SemiBold" TextTrimming="CharacterEllipsis"/>
      <Button x:Name="Close" HorizontalAlignment="Right" VerticalAlignment="Center" Width="36" Height="32" Padding="0"
              Background="Transparent" BorderThickness="0" AutomationProperties.Name="Close">
        <FontIcon x:Name="CloseIcon" FontFamily="{ThemeResource SymbolThemeFontFamily}" Glyph="&#xE711;" FontSize="12"/>
      </Button>
    </Grid>
    <Grid x:Name="Content" Grid.Row="2"/>
  </Grid>
</Grid>)";

template <typename T>
T part(const controls::Grid& root, const wchar_t* name) {
  return root.FindName(name).as<T>();
}

/** Whether `ancestor` is `node` or one of its visual parents. */
bool within(mux::DependencyObject node, const mux::DependencyObject& ancestor) {
  for (; node != nullptr; node = mux::Media::VisualTreeHelper::GetParent(node)) {
    if (node == ancestor) {
      return true;
    }
  }
  return false;
}

/** The content grid of the window `element` is shown in, or null. */
controls::Grid hostOf(const mux::UIElement& element) {
  if (element == nullptr) {
    return nullptr;
  }
  auto root = element.XamlRoot();
  if (root == nullptr) {
    return nullptr;
  }
  auto host = root.Content().try_as<controls::Grid>();
  return host != nullptr && within(element, host) ? host : nullptr;
}

} // namespace

std::shared_ptr<SheetHost> SheetHost::create(const mux::UIElement& anchor) {
  // Only an element shown in a window: one taken out of the tree may still have its XamlRoot.
  auto host = hostOf(anchor);
  if (host == nullptr) {
    return nullptr;
  }
  // The XAML must go on the UI thread whichever thread lets go of the sheet last (a view controller is finalized
  // anywhere).
  return std::shared_ptr<SheetHost>(new SheetHost(host), [](SheetHost* sheet) {
    if (GetCurrentThreadId() == nitro::windows::uiThreadId()) {
      delete sheet;
    } else {
      releaseOnUIThread([sheet] { delete sheet; });
    }
  });
}

SheetHost::SheetHost(controls::Grid host) : _host(std::move(host)) {}

SheetHost::~SheetHost() {
  // An owner let go of an open sheet (its view controller is gone): take it out of the window, without callbacks.
  _transitionDone = nullptr;
  if (_timer != nullptr) {
    _timer.Stop();
    _timer = nullptr;
    --runningTransitions;
    animatingTransitions -= _animating ? 1 : 0;
  }
  if (_overlay != nullptr) {
    try {
      removeOverlay();
    } catch (...) {
    }
  }
}

void SheetHost::build() {
  if (_overlay != nullptr) {
    return;
  }
  _overlay = mux::Markup::XamlReader::Load(kMarkup).as<controls::Grid>();
  _dim = part<controls::Border>(_overlay, L"Dim");
  _sheet = part<controls::Grid>(_overlay, L"Sheet");
  _grabber = part<controls::Border>(_overlay, L"Grabber");
  _header = part<controls::Grid>(_overlay, L"Header");
  _title = part<controls::TextBlock>(_overlay, L"Title");
  _closeButton = part<controls::Button>(_overlay, L"Close");
  _contentArea = part<controls::Grid>(_overlay, L"Content");
  mux::Automation::AutomationProperties::SetIsDialog(_sheet, true);
  std::weak_ptr<SheetHost> weak = weak_from_this();
  _dimTapped = _dim.Tapped(winrt::auto_revoke, [weak](auto&&, mux::Input::TappedRoutedEventArgs const& args) {
    if (auto self = weak.lock()) {
      args.Handled(true);
      self->requestDismiss();
    }
  });
  _closeClicked = _closeButton.Click(winrt::auto_revoke, [weak](auto&&, auto&&) {
    if (auto self = weak.lock()) {
      self->requestDismiss();
    }
  });
  // Focus going under the topmost sheet: a programmatic focus there, or the window moving focus on when the focused
  // element left the tree.
  _hostGettingFocus = _host.GettingFocus(winrt::auto_revoke, [weak](auto&&, mux::Input::GettingFocusEventArgs const& args) {
    if (auto self = weak.lock()) {
      try {
        self->keepFocus(args);
      } catch (...) {
        report();
      }
    }
  });
  _hostSizeChanged = _host.SizeChanged(winrt::auto_revoke, [weak](auto&&, auto&&) {
    if (auto self = weak.lock()) {
      self->layout();
    }
  });
  _contentAreaSizeChanged = _contentArea.SizeChanged(winrt::auto_revoke, [weak](auto&&, mux::SizeChangedEventArgs const& args) {
    auto self = weak.lock();
    if (self == nullptr || self->_content == nullptr) {
      return;
    }
    const double width = args.NewSize().Width;
    const double height = args.NewSize().Height;
    self->_content.Width(width);
    self->_content.Height(height);
    if (width == self->_lastWidth && height == self->_lastHeight) {
      return;
    }
    self->_lastWidth = width;
    self->_lastHeight = height;
    if (self->_onSize) {
      try {
        self->_onSize(width, height);
      } catch (...) {
        report();
      }
    }
  });
  applyOptions();
}

void SheetHost::layout() {
  if (_overlay == nullptr) {
    return;
  }
  // The window's content in points, scaled as the root view is (an emulated display scale in tests).
  const double scale = WinContext::testScale();
  const double width = _host.ActualWidth() / scale;
  const double height = _host.ActualHeight() / scale;
  _overlay.Width(width);
  _overlay.Height(height);
  if (scale == 1.0) {
    _overlay.RenderTransform(nullptr);
  } else {
    mux::Media::ScaleTransform transform;
    transform.ScaleX(scale);
    transform.ScaleY(scale);
    _overlay.RenderTransform(transform);
  }
  const double fraction = std::clamp(_options.detent.value_or(1.0), 0.1, 1.0);
  const double sheetHeight = std::max(std::min(120.0, height), std::min(height - kTopGap, std::round(height * fraction)));
  const double sheetWidth = std::max(0.0, std::min(width, kMaxWidth));
  _sheet.Width(sheetWidth);
  _sheet.Height(std::max(0.0, sheetHeight));
  // As a view's (WinView::applyCornerRadius): at most half the sheet's shorter side, less half its border, which WinUI
  // draws that much further out. WinUI on its own scales the corners down per side, which flattens a large radius
  // (`sheetCornerRadius: 9999`) into a curve along the whole top edge. Applied at every size the sheet takes.
  const double limit = std::min(sheetWidth, sheetHeight) / 2 - kBorderWidth / 2;
  const double radius = std::clamp(_options.cornerRadius.value_or(8), 0.0, std::max(0.0, limit));
  _sheet.CornerRadius(mux::CornerRadius{radius, radius, 0, 0});
}

void SheetHost::applyOptions() {
  if (_overlay == nullptr) {
    return;
  }
  _grabber.Visibility(_options.grabberVisible ? mux::Visibility::Visible : mux::Visibility::Collapsed);
  _header.Visibility(_options.headerShown ? mux::Visibility::Visible : mux::Visibility::Collapsed);
  _title.Text(toHString(_options.title));
  if (_options.headerTint.has_value()) {
    const auto brush = toBrush(*_options.headerTint);
    _title.Foreground(brush);
    _closeButton.Foreground(brush);
  } else {
    _title.ClearValue(controls::TextBlock::ForegroundProperty());
    _closeButton.ClearValue(controls::Control::ForegroundProperty());
  }
  mux::Automation::AutomationProperties::SetName(_sheet, toHString(_options.title.empty() ? "Sheet" : _options.title));
  layout();
}

void SheetHost::setOptions(const SheetOptions& options) {
  _options = options;
  applyOptions();
}

void SheetHost::setOnDismissRequest(std::function<void()> onDismissRequest) {
  _onDismissRequest = std::move(onDismissRequest);
}

std::pair<double, double> SheetHost::contentSize() const {
  if (_contentArea == nullptr) {
    return {0, 0};
  }
  return {_contentArea.ActualWidth(), _contentArea.ActualHeight()};
}

mux::FrameworkElement SheetHost::sheetElement() const {
  return _sheet;
}

void SheetHost::show(const mux::FrameworkElement& content, SizeHandler onSize, bool animated, std::function<void()> shown) {
  ensureTeardownHook();
  build();
  if (_open) {
    throw std::logic_error("The sheet is already open.");
  }
  if (auto parent = mux::Media::VisualTreeHelper::GetParent(content).try_as<controls::Panel>()) {
    uint32_t index = 0;
    if (parent.Children().IndexOf(content, index)) {
      parent.Children().RemoveAt(index);
    }
  }
  _content = content;
  _onSize = std::move(onSize);
  _lastWidth = -1;
  _lastHeight = -1;
  content.HorizontalAlignment(mux::HorizontalAlignment::Left);
  content.VerticalAlignment(mux::VerticalAlignment::Top);
  _contentArea.Children().Append(content);
  // Focus goes into the sheet (and comes back on close); the window may still be laying out the sheet, so it moves once
  // the sheet is in the tree.
  if (auto root = _host.XamlRoot()) {
    if (auto focused = mux::Input::FocusManager::GetFocusedElement(root)) {
      _previousFocus = winrt::make_weak(focused.as<mux::DependencyObject>());
    }
  }
  _host.Children().Append(_overlay);
  _open = true;
  _closing = false;
  {
    auto& list = sheets();
    std::erase_if(list, [](const auto& weak) { return weak.expired(); });
    list.push_back(weak_from_this());
  }
  updateCoverage(_host);
  layout();
  std::weak_ptr<SheetHost> weak = weak_from_this();
  nitro::windows::enqueueOnUIThread([weak] {
    auto self = weak.lock();
    if (self == nullptr || !self->_open || self->_closing) {
      return;
    }
    try {
      // Unless something in the sheet took focus already (a text input JS focused right after presenting).
      auto root = self->_host.XamlRoot();
      auto focused = root == nullptr ? nullptr : mux::Input::FocusManager::GetFocusedElement(root).try_as<mux::DependencyObject>();
      if (focused == nullptr || !within(focused, self->_overlay)) {
        self->_sheet.Focus(mux::FocusState::Programmatic);
      }
    } catch (...) {
      report();
    }
  });
  // The opening holds the sheet, as the closing does: its completion runs even if the owner lets go of it meanwhile (the
  // presented controller collected with the screen that presented it). The teardown hook ends it at a reload or the exit.
  startTransition(true, animated, [keep = shared_from_this(), shown = std::move(shown)] {
    if (shown) {
      shown();
    }
  });
}

void SheetHost::keepFocus(const mux::Input::GettingFocusEventArgs& args) {
  if (!_open || _closing || topmost(_host).get() != this) {
    return;
  }
  const auto target = args.NewFocusedElement();
  if (target == nullptr || inOverlayLayer(target)) {
    // Nothing, or a layer over the app and its sheets (the dev tools): its own.
    return;
  }
  for (mux::DependencyObject node = target; node != nullptr; node = mux::Media::VisualTreeHelper::GetParent(node)) {
    if (node == _overlay) {
      return;
    }
    if (node == _host) {
      // Under the sheet: the sheet takes it.
      if (!args.TrySetNewFocusedElement(_sheet)) {
        args.Cancel(true);
      }
      args.Handled(true);
      return;
    }
  }
  // Not in the window's content (a flyout or a menu in a popup, opened from the sheet): its own.
}

void SheetHost::close(bool animated, std::function<void()> closed) {
  if (_open && !_closing) {
    // An opening still running ends first (its completion runs); the sheet then closes from where it is, animated.
    finishTransition();
  }
  if (!_open) {
    if (closed) {
      closed();
    }
    return;
  }
  if (_closing) {
    // Already on its way out: this completion runs when it is gone too.
    auto previous = std::move(_transitionDone);
    _transitionDone = [previous = std::move(previous), closed = std::move(closed)] {
      if (previous) {
        previous();
      }
      if (closed) {
        closed();
      }
    };
    return;
  }
  _closing = true;
  updateCoverage(_host);
  startTransition(false, animated, std::move(closed));
}

void SheetHost::requestDismiss() {
  if (!_open || _closing || !_onDismissRequest) {
    return;
  }
  try {
    _onDismissRequest();
  } catch (...) {
    report();
  }
}

void SheetHost::startTransition(bool opening, bool animated, std::function<void()> done) {
  // A transition still running ends first (its completion runs): an open that is closed at once completes, then closes.
  finishTransition();
  if (!_open) {
    // The finished transition closed the sheet.
    if (done) {
      done();
    }
    return;
  }
  const bool animate = animated && HybridAnimator::animationsEnabled() && _host.ActualHeight() > 0;
  const double seconds = animate ? (opening ? kOpenSeconds : kCloseSeconds) : 0;
  const float offscreen = static_cast<float>(std::max(_sheet.Height(), 0.0) + 1);
  const float shownY = 0;
  const float hiddenY = offscreen;
  // The element's own values are the final ones at once; the animations show the way there on top of them.
  _dim.Opacity(opening ? 1.0 : 0.0);
  _sheet.Translation({0, opening ? shownY : hiddenY, 0});
  if (animate) {
    const auto compositor = mux::Media::CompositionTarget::GetCompositorForCurrentThread();
    const auto ease = compositor.CreateCubicBezierEasingFunction({0.1f, 0.9f}, {0.2f, 1.0f});
    const auto duration = winrt::Windows::Foundation::TimeSpan(static_cast<int64_t>(seconds * 10'000'000));
    auto fade = compositor.CreateScalarKeyFrameAnimation();
    fade.InsertKeyFrame(0, opening ? 0.0f : 1.0f);
    fade.InsertKeyFrame(1, opening ? 1.0f : 0.0f, ease);
    fade.Duration(duration);
    fade.Target(L"Opacity");
    _dim.StartAnimation(fade);
    auto slide = compositor.CreateVector3KeyFrameAnimation();
    slide.InsertKeyFrame(0, {0, opening ? hiddenY : shownY, 0});
    slide.InsertKeyFrame(1, {0, opening ? shownY : hiddenY, 0}, ease);
    slide.Duration(duration);
    slide.Target(L"Translation");
    _sheet.StartAnimation(slide);
  }
  _transitionDone = std::move(done);
  _timer = winrt::Microsoft::UI::Dispatching::DispatcherQueue::GetForCurrentThread().CreateTimer();
  _timer.Interval(std::chrono::milliseconds(static_cast<int64_t>(seconds * 1000)));
  _timer.IsRepeating(false);
  std::weak_ptr<SheetHost> weak = weak_from_this();
  const uint64_t transition = ++_transition;
  _timer.Tick([weak, transition](auto&&, auto&&) {
    if (auto self = weak.lock(); self != nullptr && self->_transition == transition) {
      self->finishTransition();
    }
  });
  ++runningTransitions;
  _animating = animate;
  animatingTransitions += animate ? 1 : 0;
  _timer.Start();
}

void SheetHost::finishTransition() {
  if (_timer == nullptr) {
    return;
  }
  _timer.Stop();
  _timer = nullptr;
  ++_transition;
  --runningTransitions;
  animatingTransitions -= _animating ? 1 : 0;
  _animating = false;
  // Kept alive through the completion, which may let go of the sheet.
  auto keep = shared_from_this();
  if (_closing) {
    // Contained: the completion below holds the sheet and its controller or screen, and is lost if this throws past it.
    try {
      removeOverlay();
    } catch (...) {
      report();
    }
  }
  auto done = std::move(_transitionDone);
  _transitionDone = nullptr;
  if (done) {
    try {
      done();
    } catch (...) {
      report();
    }
  }
}

void SheetHost::removeOverlay() {
  const bool wasOpen = _open;
  _open = false;
  _closing = false;
  if (_overlay == nullptr) {
    return;
  }
  // Focus back where it was before the sheet opened, if that is still in the window and the sheet had it.
  bool hadFocus = false;
  if (auto root = _host.XamlRoot()) {
    if (auto focused = mux::Input::FocusManager::GetFocusedElement(root)) {
      for (auto node = focused.try_as<mux::DependencyObject>(); node != nullptr; node = mux::Media::VisualTreeHelper::GetParent(node)) {
        if (node == _overlay) {
          hadFocus = true;
          break;
        }
      }
    }
  }
  // The content may have moved elsewhere while the sheet closed: its size is then no longer the sheet's to reset.
  if (_content != nullptr && mux::Media::VisualTreeHelper::GetParent(_content) == _contentArea) {
    _content.Width(std::numeric_limits<double>::quiet_NaN());
    _content.Height(std::numeric_limits<double>::quiet_NaN());
  }
  _content = nullptr;
  _contentArea.Children().Clear();
  uint32_t index = 0;
  if (_host.Children().IndexOf(_overlay, index)) {
    _host.Children().RemoveAt(index);
  }
  {
    // By owner, without locking: this also runs in the destructor, where this sheet's entry has expired already, and a
    // lock here could make this the last owner of another sheet, whose destructor would erase from the same list.
    const std::weak_ptr<SheetHost> self = weak_from_this();
    auto& list = sheets();
    std::erase_if(list, [&self](const auto& weak) { return weak.expired() || (!weak.owner_before(self) && !self.owner_before(weak)); });
  }
  updateCoverage(_host);
  if (wasOpen && hadFocus) {
    if (auto previous = _previousFocus.get()) {
      // Under a sheet still open, the focus lands on that sheet instead (keepFocus).
      if (auto element = previous.try_as<mux::UIElement>(); element != nullptr && inWindow(element)) {
        element.Focus(mux::FocusState::Programmatic);
      }
    }
  }
  _previousFocus = nullptr;
}

std::shared_ptr<SheetHost> SheetHost::topmost(const controls::Grid& host) {
  const auto list = sheets();
  for (auto it = list.rbegin(); it != list.rend(); ++it) {
    if (auto sheet = it->lock(); sheet != nullptr && sheet->_host == host && sheet->_open && !sheet->_closing) {
      return sheet;
    }
  }
  return nullptr;
}

void SheetHost::updateCoverage(const controls::Grid& host) {
  const auto top = topmost(host);
  const auto list = sheets();
  for (const auto& weak : list) {
    if (auto sheet = weak.lock(); sheet != nullptr && sheet->_host == host && sheet->_closeButton != nullptr) {
      sheet->_closeButton.IsEnabled(sheet == top || sheet->_closing || !sheet->_open);
    }
  }
  announceCoverage(host);
}

void SheetHost::announceCoverage(const controls::Grid& host) {
  namespace peers = winrt::Microsoft::UI::Xaml::Automation::Peers;
  using winrt::Microsoft::UI::Xaml::Automation::AutomationElementIdentifiers;
  // Runs inside removeOverlay, before a transition's completion is taken: nothing here may lose it.
  // Every sheet held until this returns: a lock below that made the UI thread a sheet's last owner would destroy it
  // mid-loop, and its removeOverlay would come back here, change the list `entry` points into and take a child of
  // `host` away. Declared outside the try, so a last release runs once everything here is done.
  std::vector<std::shared_ptr<SheetHost>> held;
  try {
    for (const auto& weak : sheets()) {
      if (auto sheet = weak.lock()) {
        held.push_back(std::move(sheet));
      }
    }
    // For each window's content grid, whether each of its layers (the root view, each sheet's overlay) was in reach
    // when it was last announced. By element, not by position in the sheet list: that list holds every window's
    // sheets, and a sheet closing in another window moves the positions.
    struct Announced {
      winrt::weak_ref<controls::Grid> host;
      std::vector<std::pair<winrt::weak_ref<mux::UIElement>, bool>> reach;
    };
    static std::vector<Announced> announced;
    std::erase_if(announced, [](const Announced& entry) { return entry.host.get() == nullptr; });
    auto entry = std::find_if(announced.begin(), announced.end(), [&](const Announced& candidate) { return candidate.host.get() == host; });
    if (entry == announced.end()) {
      announced.push_back({winrt::make_weak(host), {}});
      entry = std::prev(announced.end());
    }
    const int top = topLayer(host);
    const auto list = sheets();
    std::vector<std::pair<winrt::weak_ref<mux::UIElement>, bool>> now;
    std::vector<mux::UIElement> children;
    for (const auto& child : host.Children()) {
      children.push_back(child);
    }
    for (const auto& child : children) {
      const bool reachable = sheetLayer(child) >= top;
      now.emplace_back(winrt::make_weak(child), reachable);
      // A layer not announced yet was in reach: the root view before the window's first sheet, a sheet that just opened
      // on top.
      const auto found = std::find_if(entry->reach.begin(), entry->reach.end(), [&](const auto& candidate) { return candidate.first.get() == child; });
      const bool wasReachable = found == entry->reach.end() || found->second;
      if (wasReachable == reachable) {
        continue;
      }
      // What a client can hold of the layer: a sheet's dialog (its overlay grid has no automation peer), else the layer
      // itself (the root view). Peers are only looked up: an element no client asked for has nothing cached to update.
      mux::UIElement target = child;
      for (const auto& weak : list) {
        if (auto sheet = weak.lock(); sheet != nullptr && sheet->_overlay == child && sheet->_sheet != nullptr) {
          target = sheet->_sheet;
        }
      }
      if (auto peer = peers::FrameworkElementAutomationPeer::FromElement(target)) {
        peer.RaisePropertyChangedEvent(AutomationElementIdentifiers::IsEnabledProperty(), winrt::box_value(wasReachable), winrt::box_value(reachable));
        peer.RaiseStructureChangedEvent(peers::AutomationStructureChangeType::ChildrenInvalidated, nullptr);
      }
    }
    entry->reach = std::move(now);
  } catch (...) {
    report();
  }
}

bool SheetHost::covered(const mux::UIElement& element) {
  // Nothing is covered while no sheet is open, which every peer asks: no tree walk then. A copy, as everywhere a loop
  // locks (see sheets()), once there is anything to copy.
  if (sheets().empty()) {
    return false;
  }
  const auto list = sheets();
  if (std::none_of(list.begin(), list.end(), [](const auto& weak) {
        const auto sheet = weak.lock();
        return sheet != nullptr && sheet->_open && !sheet->_closing;
      })) {
    return false;
  }
  auto host = hostOf(element);
  return host != nullptr && topLayer(host) > sheetLayer(element);
}

bool SheetHost::inWindow(const mux::UIElement& element) {
  return hostOf(element) != nullptr;
}

bool SheetHost::requestDismissTopmost(const controls::Grid& host) {
  const auto list = sheets();
  for (auto it = list.rbegin(); it != list.rend(); ++it) {
    if (auto sheet = it->lock(); sheet != nullptr && sheet->_host == host && sheet->_open && !sheet->_closing) {
      sheet->requestDismiss();
      return true;
    }
  }
  return false;
}

int SheetHost::sheetLayer(const mux::UIElement& element) {
  const auto list = sheets();
  for (mux::DependencyObject node = element; node != nullptr; node = mux::Media::VisualTreeHelper::GetParent(node)) {
    for (size_t index = 0; index < list.size(); ++index) {
      if (auto sheet = list[index].lock(); sheet != nullptr && sheet->_open && sheet->_overlay == node) {
        return static_cast<int>(index) + 1;
      }
    }
  }
  return 0;
}

int SheetHost::topLayer(const controls::Grid& host) {
  const auto list = sheets();
  for (size_t index = list.size(); index > 0; --index) {
    if (auto sheet = list[index - 1].lock(); sheet != nullptr && sheet->_host == host && sheet->_open && !sheet->_closing) {
      return static_cast<int>(index);
    }
  }
  return 0;
}

size_t SheetHost::openCount() {
  size_t count = 0;
  const auto list = sheets();
  for (const auto& weak : list) {
    if (auto sheet = weak.lock(); sheet != nullptr && sheet->_open) {
      ++count;
    }
  }
  return count;
}

size_t SheetHost::transitionCount() {
  return runningTransitions;
}

size_t SheetHost::animatingCount() {
  return animatingTransitions;
}

void SheetHost::finishClosing(const mux::UIElement& content) {
  const auto list = sheets();
  for (const auto& weak : list) {
    if (auto sheet = weak.lock(); sheet != nullptr && sheet->_closing && sheet->_content != nullptr && sheet->_content == content) {
      sheet->finishTransition();
    }
  }
}

void SheetHost::finishAllTransitions() {
  const auto list = sheets();
  for (const auto& weak : list) {
    if (auto sheet = weak.lock()) {
      sheet->finishTransition();
    }
  }
}

} // namespace margelo::nitro::renderer
