#include "SheetHost.hpp"
#include "NativeElement.hpp"
#include "NativeWindow.hpp"
#include "OverlayLayers.hpp"
#include <NitroUIErrors/UncaughtErrorReporter.hpp>
#include <NitroModules/WindowsUIThread.hpp>
#include <NitroUIRenderer/HybridAnimator.hpp>
#include <NitroUIRenderer/WinView.hpp>
#include <algorithm>
#include <chrono>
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
/** The strip at the top of a sheet with detents to drag between: tall enough to take hold of, the grabber in it or not. */
constexpr double kDragHandleHeight = 20;
/** The strip that only shows the grabber: its top margin and its height. */
constexpr double kGrabberHandleHeight = 11;
constexpr double kSettleSeconds = 0.25;
/** A drag let go of below this much of the lowest detent's height asks to dismiss, as does a flick down from it. */
constexpr double kDismissFraction = 0.6;
/** How far ahead a drag's speed carries it when let go of, in seconds of that speed. */
constexpr double kProjectionSeconds = 0.15;

double nowMs() {
  return std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now().time_since_epoch()).count();
}

void report() {
  nitroui::UncaughtErrorReporter::report(ErrorSource::UICallback, std::current_exception());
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
    <Grid x:Name="Handle" Height="11" Background="Transparent" Visibility="Collapsed">
      <Button x:Name="Resize" HorizontalAlignment="Stretch" VerticalAlignment="Stretch" HorizontalContentAlignment="Center"
              VerticalContentAlignment="Top" Padding="0" MinWidth="0" MinHeight="0" BorderThickness="0" CornerRadius="0"
              Background="Transparent" IsTabStop="False" IsHitTestVisible="False" AutomationProperties.Name="Sheet size"
              AutomationProperties.AccessibilityView="Raw">
        <Button.Resources>
          <SolidColorBrush x:Key="ButtonBackgroundPointerOver" Color="Transparent"/>
          <SolidColorBrush x:Key="ButtonBackgroundPressed" Color="Transparent"/>
          <SolidColorBrush x:Key="ButtonBackgroundDisabled" Color="Transparent"/>
          <SolidColorBrush x:Key="ButtonBorderBrushPointerOver" Color="Transparent"/>
          <SolidColorBrush x:Key="ButtonBorderBrushPressed" Color="Transparent"/>
          <SolidColorBrush x:Key="ButtonBorderBrushDisabled" Color="Transparent"/>
        </Button.Resources>
        <Border x:Name="Grabber" Width="36" Height="5" CornerRadius="2.5" Margin="0,6,0,0" HorizontalAlignment="Center"
                VerticalAlignment="Top" Background="{ThemeResource ControlStrongFillColorDefaultBrush}" Visibility="Collapsed"/>
      </Button>
    </Grid>
    <Grid x:Name="Header" Grid.Row="1" Height="48" Padding="16,0,8,0" Background="Transparent" Visibility="Collapsed">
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
  if (_settleTimer != nullptr) {
    _settleTimer.Stop();
    _settleTimer = nullptr;
  }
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
  _handle = part<controls::Grid>(_overlay, L"Handle");
  _grabber = part<controls::Border>(_overlay, L"Grabber");
  _resize = part<controls::Button>(_overlay, L"Resize");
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
  // The sheet's top moves it between its detents: the grabber's strip (its Resize button takes no pointer input: the
  // strip has it), and the header (its empty part and title; not its Close button, which handles its own presses).
  listenForDrags(_handle, _handleEvents);
  listenForDrags(_header, _headerEvents);
  // The keyboard's and UI Automation's way between the detents: the grabber strip's button. Up and Down move a detent
  // up or down; Enter, Space and Invoke go to the next one up, from the highest back to the lowest (as UIKit's grabber
  // does for VoiceOver).
  _resizeClicked = _resize.Click(winrt::auto_revoke, [weak](auto&&, auto&&) {
    if (auto self = weak.lock()) {
      try {
        self->stepDetent(1, true);
      } catch (...) {
        report();
      }
    }
  });
  _resizeKeyDown = _resize.KeyDown(winrt::auto_revoke, [weak](auto&&, mux::Input::KeyRoutedEventArgs const& args) {
    using winrt::Windows::System::VirtualKey;
    const auto key = args.Key();
    if (key != VirtualKey::Up && key != VirtualKey::Down) {
      return;
    }
    if (auto self = weak.lock()) {
      try {
        self->stepDetent(key == VirtualKey::Up ? 1 : -1, false);
        args.Handled(true);
      } catch (...) {
        report();
      }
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
  const double scale = windowTestScale(_host);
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
  // Its detent's height; while a drag moves it, the drag's; while it settles, as tall as it is on its way.
  // Below the lowest detent a drag moves the whole sheet down (its Translation) at that detent's height.
  const double sheetHeight = _drag.has_value()    ? std::max(_drag->height, heightFor(_options.detents.front()))
                             : _settleTimer != nullptr ? _settleHeight
                                                       : heightFor(_detent.value_or(1.0));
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

double SheetHost::heightFor(double fraction) const {
  const double height = _host.ActualHeight() / windowTestScale(_host);
  return std::max(std::min(120.0, height), std::min(height - kTopGap, std::round(height * std::clamp(fraction, 0.1, 1.0))));
}

bool SheetHost::draggable() const {
  return _options.detents.size() >= 2;
}

void SheetHost::applyOptions() {
  if (_overlay == nullptr) {
    return;
  }
  const bool canDrag = draggable();
  _handle.Visibility(_options.grabberVisible || canDrag ? mux::Visibility::Visible : mux::Visibility::Collapsed);
  _handle.Height(canDrag ? kDragHandleHeight : kGrabberHandleHeight);
  _grabber.Visibility(_options.grabberVisible ? mux::Visibility::Visible : mux::Visibility::Collapsed);
  _resize.IsTabStop(canDrag);
  mux::Automation::AutomationProperties::SetAccessibilityView(_resize, canDrag ? mux::Automation::Peers::AccessibilityView::Content
                                                                              : mux::Automation::Peers::AccessibilityView::Raw);
  updateResizeStatus();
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
  // As iOS: the initial detent applies when the sheet is presented. Open, the sheet stays at the detent it is at (the
  // user's); new detents that leave it out put it at the lowest of them, as UIKit's sheet with no selected detent. A
  // sheet with no detents to move between takes its one height.
  const bool detentsChanged = options.detents != _options.detents;
  std::optional<double> detent = _detent;
  if (!_open || !_detent.has_value() || options.detents.size() < 2) {
    detent = options.detent;
  } else if (detentsChanged && std::find(options.detents.begin(), options.detents.end(), *_detent) == options.detents.end()) {
    detent = options.detents.front();
  }
  if (detent != _detent || detentsChanged) {
    if (_drag.has_value()) {
      _drag.reset();
      _handle.ReleasePointerCaptures();
      _header.ReleasePointerCaptures();
      // Dragged below the lowest detent, the whole sheet was moved down: it goes back up (finishSettling clears that
      // only for a settle).
      _sheet.Translation({0, 0, 0});
    }
    finishSettling();
  }
  _options = options;
  _detent = detent;
  applyOptions();
}

bool SheetHost::stepDetent(int direction, bool wrap) {
  if (!draggable() || !_open || _closing || _timer != nullptr || _drag.has_value() || topmost(_host).get() != this) {
    return false;
  }
  const auto& detents = _options.detents;
  // Where it is: the detent nearest its own.
  size_t index = 0;
  for (size_t candidate = 1; candidate < detents.size(); ++candidate) {
    if (std::abs(detents[candidate] - _detent.value_or(1.0)) < std::abs(detents[index] - _detent.value_or(1.0))) {
      index = candidate;
    }
  }
  const auto last = static_cast<ptrdiff_t>(detents.size()) - 1;
  ptrdiff_t next = static_cast<ptrdiff_t>(index) + direction;
  next = wrap && next > last ? 0 : std::clamp<ptrdiff_t>(next, 0, last);
  if (static_cast<size_t>(next) == index && _detent == detents[index]) {
    return false;
  }
  finishSettling();
  const double from = _sheet.Height();
  _detent = detents[static_cast<size_t>(next)];
  settle(from, *_detent);
  updateResizeStatus();
  return true;
}

void SheetHost::updateResizeStatus() {
  if (_resize == nullptr) {
    return;
  }
  const auto& detents = _options.detents;
  size_t index = 0;
  for (size_t candidate = 1; candidate < detents.size(); ++candidate) {
    if (std::abs(detents[candidate] - _detent.value_or(1.0)) < std::abs(detents[index] - _detent.value_or(1.0))) {
      index = candidate;
    }
  }
  const winrt::hstring status{detents.size() < 2 ? std::wstring() : L"Height " + std::to_wstring(index + 1) + L" of " + std::to_wstring(detents.size())};
  const auto previous = mux::Automation::AutomationProperties::GetItemStatus(_resize);
  if (previous == status) {
    return;
  }
  mux::Automation::AutomationProperties::SetItemStatus(_resize, status);
  // Narrator, on the button, says the new height.
  if (auto peer = mux::Automation::Peers::FrameworkElementAutomationPeer::FromElement(_resize)) {
    peer.RaisePropertyChangedEvent(mux::Automation::AutomationElementIdentifiers::ItemStatusProperty(), winrt::box_value(previous), winrt::box_value(status));
  }
}

std::shared_ptr<SheetHost> SheetHost::topmostOf(const mux::UIElement& element) {
  auto host = hostOf(element);
  return host == nullptr ? nullptr : topmost(host);
}

mux::FrameworkElement SheetHost::dragHandle() const {
  return _handle;
}

void SheetHost::listenForDrags(const mux::UIElement& element, DragEvents& events) {
  std::weak_ptr<SheetHost> weak = weak_from_this();
  events.pressed = element.PointerPressed(winrt::auto_revoke, [weak](winrt::Windows::Foundation::IInspectable const& sender, mux::Input::PointerRoutedEventArgs const& args) {
    if (auto self = weak.lock()) {
      try {
        self->dragStarted(sender.as<mux::UIElement>(), args);
      } catch (...) {
        report();
      }
    }
  });
  events.moved = element.PointerMoved(winrt::auto_revoke, [weak](auto&&, mux::Input::PointerRoutedEventArgs const& args) {
    if (auto self = weak.lock()) {
      try {
        self->dragMoved(args);
      } catch (...) {
        report();
      }
    }
  });
  const auto ended = [weak](bool cancelled) {
    return [weak, cancelled](auto&&, mux::Input::PointerRoutedEventArgs const& args) {
      auto self = weak.lock();
      if (self == nullptr || !self->_drag.has_value() || args.Pointer().PointerId() != self->_drag->pointer) {
        return;
      }
      try {
        args.Handled(true);
        self->dragEnded(cancelled);
      } catch (...) {
        report();
      }
    };
  };
  events.released = element.PointerReleased(winrt::auto_revoke, ended(false));
  events.lost = element.PointerCaptureLost(winrt::auto_revoke, ended(true));
  events.canceled = element.PointerCanceled(winrt::auto_revoke, ended(true));
}

void SheetHost::dragStarted(const mux::UIElement& source, const mux::Input::PointerRoutedEventArgs& args) {
  // Only the topmost sheet, open and not moving in or out, with detents to move between; a mouse with its left button.
  if (!draggable() || !_open || _closing || _timer != nullptr || _drag.has_value() || topmost(_host).get() != this) {
    return;
  }
  const auto point = args.GetCurrentPoint(nullptr);
  if (args.Pointer().PointerDeviceType() == winrt::Microsoft::UI::Input::PointerDeviceType::Mouse && !point.Properties().IsLeftButtonPressed()) {
    return;
  }
  finishSettling();
  if (!source.CapturePointer(args.Pointer())) {
    return;
  }
  const double y = point.Position().Y / windowTestScale(_host);
  Drag drag;
  drag.pointer = args.Pointer().PointerId();
  drag.startY = y;
  drag.startHeight = _sheet.Height();
  drag.height = drag.startHeight;
  drag.lastY = y;
  drag.lastTime = nowMs();
  _drag = drag;
  args.Handled(true);
}

void SheetHost::dragMoved(const mux::Input::PointerRoutedEventArgs& args) {
  if (!_drag.has_value() || args.Pointer().PointerId() != _drag->pointer) {
    return;
  }
  const double scale = windowTestScale(_host);
  const double y = args.GetCurrentPoint(nullptr).Position().Y / scale;
  const double now = nowMs();
  const double highest = heightFor(_options.detents.back());
  const double windowHeight = _host.ActualHeight() / scale;
  // Up past the highest detent the sheet follows a third of the way; down, as far as the pointer goes.
  double height = _drag->startHeight + (_drag->startY - y);
  if (height > highest) {
    height = highest + (height - highest) / 3;
  }
  height = std::clamp(height, 0.0, windowHeight);
  if (now > _drag->lastTime) {
    // Points a second, upward positive, smoothed over the latest moves.
    const double velocity = (_drag->lastY - y) / (now - _drag->lastTime) * 1000;
    _drag->velocity = _drag->velocity * 0.4 + velocity * 0.6;
  }
  _drag->lastY = y;
  _drag->lastTime = now;
  _drag->height = height;
  // Below the lowest detent the sheet keeps that height and moves down, as an iOS sheet does under the finger.
  _sheet.Translation({0, static_cast<float>(std::max(0.0, heightFor(_options.detents.front()) - height)), 0});
  layout();
  args.Handled(true);
}

void SheetHost::dragEnded(bool cancelled) {
  if (!_drag.has_value()) {
    return;
  }
  const Drag drag = *_drag;
  _drag.reset();
  // Its capture goes too (the capture-lost event this raises finds no drag).
  _handle.ReleasePointerCaptures();
  _header.ReleasePointerCaptures();
  // A pointer that rested before it let go carries no speed.
  const double velocity = nowMs() - drag.lastTime > 100 ? 0 : drag.velocity;
  const double projected = drag.height + velocity * kProjectionSeconds;
  const double lowest = heightFor(_options.detents.front());
  if (!cancelled && (drag.height < lowest * kDismissFraction || (drag.height < lowest && projected < lowest * kDismissFraction))) {
    // Down past the lowest detent: asked to dismiss (as a swipe down on an iOS sheet), from where the drag left it. A close
    // slides it out from there; refused, it rises back to the lowest detent.
    _detent = _options.detents.front();
    updateResizeStatus();
    requestDismiss();
    if (_open && !_closing) {
      settle(drag.height, *_detent);
    }
    return;
  }
  double nearest = _options.detents.front();
  for (const double detent : _options.detents) {
    if (std::abs(heightFor(detent) - projected) < std::abs(heightFor(nearest) - projected)) {
      nearest = detent;
    }
  }
  _detent = nearest;
  updateResizeStatus();
  settle(drag.height, nearest);
}

void SheetHost::settle(double from, double detent) {
  finishSettling();
  const double to = heightFor(detent);
  if (!HybridAnimator::animationsEnabled() || std::abs(to - from) < 0.5 || !_open || _closing) {
    _sheet.Translation({0, 0, 0});
    layout();
    return;
  }
  // Growing, it takes its new height at once and rises from where the drag left its top; shrinking, it moves down as
  // tall as it is, and takes its height at the end (its bottom goes out of the window on the way, not up from it).
  const bool grows = to > from;
  _settleHeight = grows ? to : from;
  const float offset = static_cast<float>(std::abs(to - from));
  const auto compositor = mux::Media::CompositionTarget::GetCompositorForCurrentThread();
  auto slide = compositor.CreateVector3KeyFrameAnimation();
  const auto ease = compositor.CreateCubicBezierEasingFunction({0.1f, 0.9f}, {0.2f, 1.0f});
  slide.InsertKeyFrame(0, {0, grows ? offset : 0.0f, 0});
  slide.InsertKeyFrame(1, {0, grows ? 0.0f : offset, 0}, ease);
  slide.Duration(winrt::Windows::Foundation::TimeSpan(static_cast<int64_t>(kSettleSeconds * 10'000'000)));
  slide.Target(L"Translation");
  _settleTimer = winrt::Microsoft::UI::Dispatching::DispatcherQueue::GetForCurrentThread().CreateTimer();
  _sheet.Translation({0, grows ? 0.0f : offset, 0});
  layout();
  _sheet.StartAnimation(slide);
  _settleAnimation = slide;
  _settleTimer.Interval(std::chrono::milliseconds(static_cast<int64_t>(kSettleSeconds * 1000)));
  _settleTimer.IsRepeating(false);
  std::weak_ptr<SheetHost> weak = weak_from_this();
  _settleTimer.Tick([weak](auto&&, auto&&) {
    if (auto self = weak.lock()) {
      try {
        self->finishSettling();
      } catch (...) {
        report();
      }
    }
  });
  _settleTimer.Start();
}

void SheetHost::finishSettling() {
  if (_settleTimer == nullptr) {
    return;
  }
  _settleTimer.Stop();
  _settleTimer = nullptr;
  if (_settleAnimation != nullptr) {
    _sheet.StopAnimation(_settleAnimation);
    _settleAnimation = nullptr;
  }
  _sheet.Translation({0, 0, 0});
  layout();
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
  // A drag or its settling ends where it is: the sheet closes from its detent.
  if (_drag.has_value()) {
    _drag.reset();
    _handle.ReleasePointerCaptures();
    _header.ReleasePointerCaptures();
  }
  finishSettling();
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
  // Closing, from where it is: down from where a drag to dismiss left it.
  const float closingFrom = opening ? shownY : std::clamp(_sheet.Translation().y, shownY, hiddenY);
  if (!opening) {
    _closingFrom = closingFrom;
  }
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
    slide.InsertKeyFrame(0, {0, opening ? hiddenY : closingFrom, 0});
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
  if (const auto menu = windowMenuSlot(host)) {
    menu.IsEnabled(!top);
  }
  if (const auto toolbar = windowToolbarSlot(host)) {
    toolbar.IsEnabled(!top);
  }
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
    const auto menu = windowMenuSlot(host);
    const auto toolbar = windowToolbarSlot(host);
    for (const auto& child : host.Children()) {
      // Their own IsEnabled change already notifies their automation peers.
      if (child == menu || child == toolbar) continue;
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

bool SheetHost::isShown(const mux::UIElement& element) {
  if (!inWindow(element)) {
    return false;
  }
  for (mux::DependencyObject node = element; node != nullptr; node = mux::Media::VisualTreeHelper::GetParent(node)) {
    if (auto ui = node.try_as<mux::UIElement>(); ui != nullptr && ui.Visibility() == mux::Visibility::Collapsed) {
      return false;
    }
  }
  return true;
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
