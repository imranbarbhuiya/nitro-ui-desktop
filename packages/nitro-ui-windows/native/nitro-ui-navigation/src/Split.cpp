#include "NativeElement.hpp"
#include "BackInput.hpp"
#include "EscapeScope.hpp"
#include "SidebarToggles.hpp"
#include "SheetHost.hpp"
#include <NitroUIErrors/UncaughtErrorReporter.hpp>
#include <NitroUINavigation/HybridNavigationScreen.hpp>
#include <NitroUINavigation/HybridNavigationSplit.hpp>
#include <NitroUIRenderer/HandlerOwner.hpp>
#include <algorithm>
#include <atomic>
#include <limits>

namespace margelo::nitro::navigation {

namespace mux = winrt::Microsoft::UI::Xaml;
namespace controls = mux::Controls;
using renderer::SheetHost;
using renderer::WinView;

namespace {

// As the macOS port: the sidebar between 180 and 360 points (224 by default), the detail at least 320, the inspector
// between 240 and 360 (or the width asked for, at least 180).
constexpr double kDefaultSidebarWidth = 224;
constexpr double kMinimumSidebarWidth = 180;
constexpr double kMaximumSidebarWidth = 360;
constexpr double kMinimumDetailWidth = 320;
constexpr double kDefaultInspectorWidth = 300;

void report() {
  nitroui::UncaughtErrorReporter::report(ErrorSource::UICallback, std::current_exception());
}

constexpr wchar_t kMarkup[] = LR"(<Grid xmlns="http://schemas.microsoft.com/winfx/2006/xaml/presentation"
      xmlns:x="http://schemas.microsoft.com/winfx/2006/xaml">
  <Grid.ColumnDefinitions>
    <ColumnDefinition x:Name="SidebarColumn" Width="0"/>
    <ColumnDefinition x:Name="SidebarDividerColumn" Width="0"/>
    <ColumnDefinition Width="*"/>
    <ColumnDefinition x:Name="InspectorDividerColumn" Width="0"/>
    <ColumnDefinition x:Name="InspectorColumn" Width="0"/>
  </Grid.ColumnDefinitions>
  <Grid x:Name="Sidebar" Grid.Column="0" Visibility="Collapsed" AutomationProperties.Name="Sidebar" AutomationProperties.LandmarkType="Navigation">
    <Grid.RowDefinitions>
      <RowDefinition Height="Auto"/>
      <RowDefinition Height="*"/>
    </Grid.RowDefinitions>
    <TextBlock x:Name="SidebarTitle" Margin="16,14,16,10" FontSize="16" FontWeight="SemiBold" TextTrimming="CharacterEllipsis"
               AutomationProperties.HeadingLevel="Level1"/>
    <Grid x:Name="SidebarPane" Grid.Row="1"/>
    <Button x:Name="CloseSidebar" Grid.Row="0" HorizontalAlignment="Right" VerticalAlignment="Top" Margin="0,6,8,0" Width="40" Height="36" Padding="0"
            Background="Transparent" BorderThickness="0" Visibility="Collapsed" AutomationProperties.Name="Hide sidebar" ToolTipService.ToolTip="Hide sidebar">
      <FontIcon FontFamily="{ThemeResource SymbolThemeFontFamily}" Glyph="&#xE711;" FontSize="12"/>
    </Button>
  </Grid>
  <Border x:Name="SidebarDivider" Grid.Column="1" Visibility="Collapsed" Background="{ThemeResource DividerStrokeColorDefaultBrush}"/>
  <Grid x:Name="Detail" Grid.Column="2" AutomationProperties.Name="Detail">
    <Grid.RowDefinitions>
      <RowDefinition Height="Auto"/>
      <RowDefinition Height="*"/>
    </Grid.RowDefinitions>
    <Grid x:Name="Bar" Height="48" Padding="4,0,16,0">
      <Grid.ColumnDefinitions>
        <ColumnDefinition Width="Auto"/>
        <ColumnDefinition Width="Auto"/>
        <ColumnDefinition Width="*"/>
      </Grid.ColumnDefinitions>
      <Button x:Name="Toggle" Width="40" Height="36" Padding="0" Background="Transparent" BorderThickness="0" Visibility="Collapsed">
        <FontIcon FontFamily="{ThemeResource SymbolThemeFontFamily}" Glyph="&#xE700;" FontSize="14"/>
      </Button>
      <Button x:Name="Back" Grid.Column="1" Width="40" Height="36" Padding="0" Background="Transparent" BorderThickness="0"
              AutomationProperties.Name="Back" ToolTipService.ToolTip="Back" Visibility="Collapsed">
        <FontIcon FontFamily="{ThemeResource SymbolThemeFontFamily}" Glyph="&#xE72B;" FontSize="14" MirroredWhenRightToLeft="True"/>
      </Button>
      <TextBlock x:Name="Title" Grid.Column="2" VerticalAlignment="Center" Margin="12,0,0,0" FontSize="16" FontWeight="SemiBold"
                 TextTrimming="CharacterEllipsis" AutomationProperties.HeadingLevel="Level1"/>
    </Grid>
  </Grid>
  <Border x:Name="Scrim" Grid.Column="2" Visibility="Collapsed" Canvas.ZIndex="1" Background="{ThemeResource SmokeFillColorDefaultBrush}"
          AutomationProperties.AccessibilityView="Raw"/>
  <Border x:Name="InspectorDivider" Grid.Column="3" Visibility="Collapsed" Background="{ThemeResource DividerStrokeColorDefaultBrush}"/>
  <Grid x:Name="Inspector" Grid.Column="4" Visibility="Collapsed" AutomationProperties.Name="Inspector" AutomationProperties.LandmarkType="Custom"
        AutomationProperties.LocalizedLandmarkType="Inspector">
    <Grid.RowDefinitions>
      <RowDefinition Height="Auto"/>
      <RowDefinition Height="*"/>
    </Grid.RowDefinitions>
    <TextBlock x:Name="InspectorTitle" Margin="16,14,16,10" FontSize="16" FontWeight="SemiBold" TextTrimming="CharacterEllipsis"
               AutomationProperties.HeadingLevel="Level2"/>
    <Grid x:Name="InspectorPane" Grid.Row="1"/>
  </Grid>
</Grid>)";

/** Takes `element` out of the panel it is in, and back to its own size (a column pane sized it to the pane). */
void detach(const mux::FrameworkElement& element) {
  if (element == nullptr) {
    return;
  }
  if (auto parent = mux::Media::VisualTreeHelper::GetParent(element).try_as<controls::Panel>()) {
    uint32_t index = 0;
    if (parent.Children().IndexOf(element, index)) {
      parent.Children().RemoveAt(index);
    }
  }
  element.Width(std::numeric_limits<double>::quiet_NaN());
  element.Height(std::numeric_limits<double>::quiet_NaN());
}

/** A column that shows one screen at the column's size: the sidebar's or the inspector's. */
struct Pane {
  controls::Grid host{nullptr};
  std::weak_ptr<HybridNavigationScreen> screen;
  mux::FrameworkElement::SizeChanged_revoker sizeChanged;

  void show(const std::shared_ptr<HybridNavigationScreen>& next) {
    auto current = screen.lock();
    if (current == next) {
      fit();
      return;
    }
    clear();
    if (next == nullptr) {
      return;
    }
    const auto element = next->native().element;
    detach(element);
    element.HorizontalAlignment(mux::HorizontalAlignment::Left);
    element.VerticalAlignment(mux::VerticalAlignment::Top);
    element.Visibility(mux::Visibility::Visible);
    host.Children().Append(element);
    screen = next;
    fit();
  }

  void clear() {
    if (auto current = screen.lock()) {
      const auto element = current->native().element;
      if (mux::Media::VisualTreeHelper::GetParent(element) == host) {
        detach(element);
      }
    }
    screen.reset();
  }

  void fit() {
    auto current = screen.lock();
    if (current == nullptr) {
      return;
    }
    const double width = host.ActualWidth();
    const double height = host.ActualHeight();
    current->native().element.Width(width);
    current->native().element.Height(height);
    current->controller()->setSize(width, height);
  }
};

/** The columns, the bar and the handlers, released with the view's XAML on the UI thread. */
struct SplitNative {
  controls::Grid outer{nullptr};
  controls::ColumnDefinition sidebarColumn{nullptr};
  controls::ColumnDefinition sidebarDividerColumn{nullptr};
  controls::ColumnDefinition inspectorDividerColumn{nullptr};
  controls::ColumnDefinition inspectorColumn{nullptr};
  controls::Grid sidebar{nullptr};
  controls::TextBlock sidebarTitle{nullptr};
  /** In the sidebar's header while it shows over the detail: hides it (for the keyboard and UI Automation too). */
  controls::Button closeSidebar{nullptr};
  controls::Primitives::ButtonBase::Click_revoker closeSidebarClicked;
  /** Keeps focus out of the detail while a sidebar is over it. */
  mux::UIElement::GettingFocus_revoker detailGettingFocus;
  /** Over the detail while the sidebar shows over it (or moved it over): a click on it hides the sidebar. */
  controls::Border scrim{nullptr};
  mux::UIElement::Tapped_revoker scrimTapped;
  mux::FrameworkElement sidebarDivider{nullptr};
  controls::Grid detail{nullptr};
  controls::Grid bar{nullptr};
  controls::Button toggle{nullptr};
  controls::Button back{nullptr};
  controls::TextBlock title{nullptr};
  mux::FrameworkElement inspectorDivider{nullptr};
  controls::Grid inspector{nullptr};
  controls::TextBlock inspectorTitle{nullptr};
  Pane sidebarPane;
  Pane inspectorPane;
  controls::Primitives::ButtonBase::Click_revoker backClicked;
  controls::Primitives::ButtonBase::Click_revoker toggleClicked;
  mux::FrameworkElement::SizeChanged_revoker detailSizeChanged;
  mux::UIElement::KeyDown_revoker keyDown;
  mux::FrameworkElement::Loaded_revoker loaded;
  mux::FrameworkElement::Unloaded_revoker unloaded;
  winrt::Windows::Foundation::IInspectable pointerPressed{nullptr};
  /** The element that had focus in a screen that moved and is not shown now, focused again once it shows. */
  winrt::weak_ref<mux::UIElement> rememberedFocus;
  /** Where focus was parked while the remembered element was hidden: it goes back only from there (or from nowhere). */
  winrt::weak_ref<mux::UIElement> parkedFocus;
  /** Cleared by `~HybridNavigationSplit` (any thread), so handlers stop reaching the view. */
  renderer::HandlerOwner<HybridNavigationSplit> owner;

  ~SplitNative() {
    if (detail != nullptr && pointerPressed != nullptr) {
      detail.RemoveHandler(mux::UIElement::PointerPressedEvent(), pointerPressed);
    }
  }
};

mux::Media::RectangleGeometry clipTo(double width, double height) {
  mux::Media::RectangleGeometry clip;
  clip.Rect({0, 0, static_cast<float>(std::max(0.0, width)), static_cast<float>(std::max(0.0, height))});
  return clip;
}

SplitNative& splitNative(renderer::NativeElement& native) {
  return *std::static_pointer_cast<SplitNative>(native.extension);
}
const SplitNative& splitNative(const renderer::NativeElement& native) {
  return *std::static_pointer_cast<SplitNative>(native.extension);
}

template <typename Element>
Element named(const controls::Grid& root, const wchar_t* name) {
  return root.FindName(name).as<Element>();
}

template <typename Listener, typename... Args>
void notify(const std::shared_ptr<std::map<int, Listener>>& listeners, Args... args) {
  auto copy = *listeners;
  for (auto& [id, listener] : copy) {
    try {
      listener.callSync(args...);
    } catch (...) {
      report();
    }
  }
}

template <typename Listener>
ListenerSubscription subscribe(const std::shared_ptr<std::map<int, Listener>>& listeners, int id, const Listener& listener) {
  listeners->insert_or_assign(id, listener);
  std::weak_ptr<std::map<int, Listener>> weak = listeners;
  return ListenerSubscription(Callback<void()>::make([weak, id] {
    if (auto alive = weak.lock()) {
      alive->erase(id);
    }
  }));
}

bool within(mux::DependencyObject node, const mux::DependencyObject& ancestor) {
  for (; node != nullptr; node = mux::Media::VisualTreeHelper::GetParent(node)) {
    if (node == ancestor) {
      return true;
    }
  }
  return false;
}

/** The element with keyboard focus, if it is inside `outer`. */
mux::UIElement focusedIn(const mux::UIElement& outer) {
  auto root = outer.XamlRoot();
  auto focused = root == nullptr ? nullptr : mux::Input::FocusManager::GetFocusedElement(root).try_as<mux::UIElement>();
  return focused != nullptr && within(focused, outer) ? focused : nullptr;
}

/** After an update moved screens: focus goes back to the element that had it, or to where it was before a collapse. */
void restoreFocus(HybridNavigationSplit& split, const mux::UIElement& focused) {
  auto& state = splitNative(split.native());
  auto remembered = state.rememberedFocus.get();
  const auto focusRemembered = [&] {
    state.rememberedFocus = nullptr;
    return remembered != nullptr && SheetHost::isShown(remembered) && remembered.Focus(mux::FocusState::Programmatic);
  };
  if (focused != nullptr && focusedIn(state.outer) != focused) {
    // The element that had focus lost it in the update.
    if (SheetHost::isShown(focused)) {
      // Moved, and shown where it went.
      focused.Focus(mux::FocusState::Programmatic);
      return;
    }
    if (!within(focused, state.bar)) {
      // In a screen not shown now (the sidebar's, under the detail's top when collapsed): back once it shows.
      state.rememberedFocus = winrt::make_weak(focused);
    } else if (focusRemembered()) {
      // The Back button went (expanded again): focus goes back where it was before the collapse.
      state.parkedFocus = nullptr;
      return;
    }
    // Meanwhile the detail's Back button or its top screen has it, so the keys still reach the split.
    const auto details = split.detailScreens();
    if (state.back.Visibility() == mux::Visibility::Visible && SheetHost::isShown(state.back) && state.back.Focus(mux::FocusState::Programmatic)) {
      state.parkedFocus = winrt::make_weak(state.back.as<mux::UIElement>());
      return;
    }
    if (!details.empty()) {
      if (auto first = mux::Input::FocusManager::FindFirstFocusableElement(details.back()->native().element).try_as<mux::UIElement>()) {
        if (first.Focus(mux::FocusState::Programmatic)) {
          state.parkedFocus = winrt::make_weak(first);
        }
      }
    }
  } else if (remembered != nullptr && SheetHost::isShown(remembered)) {
    // Only while focus is still where it was parked (or nowhere): one the user moved since (to a detail field they are
    // typing in, say) stays where they put it, and the remembered element is forgotten.
    auto root = state.outer.XamlRoot();
    auto now = root == nullptr ? nullptr : mux::Input::FocusManager::GetFocusedElement(root).try_as<mux::UIElement>();
    const auto parked = state.parkedFocus.get();
    state.parkedFocus = nullptr;
    if (now == nullptr || (parked != nullptr && now == parked)) {
      focusRemembered();
    } else {
      state.rememberedFocus = nullptr;
    }
  }
}

} // namespace

HybridNavigationSplit::HybridNavigationSplit()
    : WinView(Kind::Container), _popListeners(std::make_shared<std::map<int, Callback<void(double)>>>()),
      _collapsedListeners(std::make_shared<std::map<int, Callback<void(bool)>>>()),
      _displayModeListeners(std::make_shared<std::map<int, Callback<void(SplitDisplayMode)>>>()),
      _inspectorHiddenListeners(std::make_shared<std::map<int, Callback<void()>>>()) {
  auto state = std::make_shared<SplitNative>();
  state->owner.set(this);
  setFillsAvailableSize(true);

  auto outer = mux::Markup::XamlReader::Load(kMarkup).as<controls::Grid>();
  outer.HorizontalAlignment(mux::HorizontalAlignment::Left);
  outer.VerticalAlignment(mux::VerticalAlignment::Top);
  state->outer = outer;
  state->sidebarColumn = named<controls::ColumnDefinition>(outer, L"SidebarColumn");
  state->sidebarDividerColumn = named<controls::ColumnDefinition>(outer, L"SidebarDividerColumn");
  state->inspectorDividerColumn = named<controls::ColumnDefinition>(outer, L"InspectorDividerColumn");
  state->inspectorColumn = named<controls::ColumnDefinition>(outer, L"InspectorColumn");
  state->sidebar = named<controls::Grid>(outer, L"Sidebar");
  state->sidebarTitle = named<controls::TextBlock>(outer, L"SidebarTitle");
  state->closeSidebar = named<controls::Button>(outer, L"CloseSidebar");
  state->sidebarDivider = named<mux::FrameworkElement>(outer, L"SidebarDivider");
  state->scrim = named<controls::Border>(outer, L"Scrim");
  state->detail = named<controls::Grid>(outer, L"Detail");
  state->bar = named<controls::Grid>(outer, L"Bar");
  state->toggle = named<controls::Button>(outer, L"Toggle");
  state->back = named<controls::Button>(outer, L"Back");
  state->title = named<controls::TextBlock>(outer, L"Title");
  state->inspectorDivider = named<mux::FrameworkElement>(outer, L"InspectorDivider");
  state->inspector = named<controls::Grid>(outer, L"Inspector");
  state->inspectorTitle = named<controls::TextBlock>(outer, L"InspectorTitle");
  state->sidebarPane.host = named<controls::Grid>(outer, L"SidebarPane");
  state->inspectorPane.host = named<controls::Grid>(outer, L"InspectorPane");

  // The detail column's screens, placed by frame like a stack's.
  auto panel = _native->panel;
  panel.HorizontalAlignment(mux::HorizontalAlignment::Stretch);
  panel.VerticalAlignment(mux::VerticalAlignment::Stretch);
  controls::Grid::SetRow(panel, 1);
  state->detail.Children().Append(panel);

  auto* raw = state.get();
  const auto guarded = [raw](auto&& action) {
    if (auto self = raw->owner.lock()) {
      try {
        action(*self);
      } catch (...) {
        report();
      }
    }
  };
  state->backClicked = state->back.Click(winrt::auto_revoke, [guarded](auto&&, auto&&) { guarded([](HybridNavigationSplit& self) { self.goBack(); }); });
  state->toggleClicked = state->toggle.Click(winrt::auto_revoke, [guarded](auto&&, auto&&) {
    guarded([](HybridNavigationSplit& self) {
      // Not under a sheet (a UI Automation reference taken before it opened can still invoke the button).
      if (!SheetHost::covered(self._native->element)) {
        self.setSidebarHidden(!self._sidebarHidden);
      }
    });
  });
  state->closeSidebarClicked =
      state->closeSidebar.Click(winrt::auto_revoke, [guarded](auto&&, auto&&) { guarded([](HybridNavigationSplit& self) { self.setSidebarHidden(true); }); });
  // Esc with focus in a sidebar over the detail hides it, before the app's key listeners hear it (as a sheet takes it).
  // It holds the split's state weakly, not a pointer to it: the sidebar's XAML can outlive both.
  renderer::EscapeScope::add(state->sidebar, [weakState = std::weak_ptr<SplitNative>(state)] {
    const auto held = weakState.lock();
    auto self = held == nullptr ? nullptr : held->owner.lock();
    if (self == nullptr || !self->sidebarAboveDetail() || SheetHost::covered(self->_native->element)) {
      return false;
    }
    try {
      self->setSidebarHidden(true);
    } catch (...) {
      report();
    }
    return true;
  });
  // The detail under a sidebar over it takes no focus (Tab, a click that reached it, a programmatic focus): it goes to the
  // sidebar instead, as it would stay in a dialog.
  state->detailGettingFocus = state->detail.GettingFocus(winrt::auto_revoke, [guarded, raw](auto&&, mux::Input::GettingFocusEventArgs const& args) {
    guarded([&args, raw](HybridNavigationSplit& self) {
      if (!self.sidebarAboveDetail() || args.Cancel()) {
        return;
      }
      auto first = mux::Input::FocusManager::FindFirstFocusableElement(raw->sidebar).try_as<mux::DependencyObject>();
      if (first == nullptr || !args.TrySetNewFocusedElement(first)) {
        args.TryCancel();
      }
    });
  });
  // As UIKit's: a sidebar over the detail (or one that moved it over) hides at a tap on the detail.
  state->scrimTapped = state->scrim.Tapped(winrt::auto_revoke, [guarded](auto&&, mux::Input::TappedRoutedEventArgs const& args) {
    args.Handled(true);
    guarded([](HybridNavigationSplit& self) { self.setSidebarHidden(true); });
  });
  state->detailSizeChanged = panel.SizeChanged(winrt::auto_revoke, [guarded](auto&&, mux::SizeChangedEventArgs const& args) {
    const double width = args.NewSize().Width;
    const double height = args.NewSize().Height;
    guarded([width, height](HybridNavigationSplit& self) {
      for (const auto& screen : self.detailScreens()) {
        screen->controller()->setSize(width, height);
      }
    });
  });
  state->sidebarPane.sizeChanged =
      state->sidebarPane.host.SizeChanged(winrt::auto_revoke, [guarded, raw](auto&&, auto&&) { guarded([raw](HybridNavigationSplit&) { raw->sidebarPane.fit(); }); });
  state->inspectorPane.sizeChanged =
      state->inspectorPane.host.SizeChanged(winrt::auto_revoke, [guarded, raw](auto&&, auto&&) { guarded([raw](HybridNavigationSplit&) { raw->inspectorPane.fit(); }); });
  // Alt+Left and the Back key while focus is in the detail column; an inner stack takes them first.
  state->keyDown = state->detail.KeyDown(winrt::auto_revoke, [guarded](auto&&, mux::Input::KeyRoutedEventArgs const& args) {
    using winrt::Windows::System::VirtualKey;
    if (args.Handled()) {
      return;
    }
    // Once per press: a held key's repeats do not pop again.
    const bool back = !args.KeyStatus().WasKeyDown && (args.Key() == VirtualKey::GoBack || (args.Key() == VirtualKey::Left && altDown()));
    if (back) {
      guarded([&args](HybridNavigationSplit& self) {
        if (self.goBack()) {
          args.Handled(true);
        }
      });
    }
  });
  renderer::SidebarToggles::add(outer, [weakState = std::weak_ptr<SplitNative>(state)] {
    const auto held = weakState.lock();
    const auto self = held == nullptr ? nullptr : held->owner.lock();
    if (self == nullptr || self->_collapsed || self->sidebarScreen() == nullptr) return false;
    self->setSidebarHidden(!self->_sidebarHidden);
    return true;
  });
  // Once per press (BackInput.hpp): a stack inside the detail that popped took it.
  state->pointerPressed = winrt::box_value(mux::Input::PointerEventHandler(
      [guarded](winrt::Windows::Foundation::IInspectable const& sender, mux::Input::PointerRoutedEventArgs const& args) {
        guarded([&](HybridNavigationSplit& self) {
          const auto element = sender.as<mux::UIElement>();
          if (MouseBack::untaken(args, element) && self.goBack()) {
            MouseBack::take(args, element);
          }
        });
      }));
  state->detail.AddHandler(mux::UIElement::PointerPressedEvent(), state->pointerPressed, true);
  // The inspector's sheet needs the window. And a sidebar that is over the detail as the split comes into the window
  // (mounted with sidebarOverDetail) takes focus, as when it comes over. The details there then are the ones it mounts
  // over, even when no update ran in the window: the next one shown takes the sidebar's place.
  state->loaded = outer.Loaded(winrt::auto_revoke, [guarded](auto&&, auto&&) {
    guarded([](HybridNavigationSplit& self) {
      if (!self._placedInWindow) {
        const auto details = self.detailScreens();
        self._shownDetails.assign(details.begin(), details.end());
        self._placedInWindow = true;
      }
      self.updateInspector();
      self.moveSidebarFocus({false, false});
    });
  });
  // Out of the window, the inspector's sheet closes with it, as a stack's sheets do (Stack.cpp). Loaded opens it again.
  state->unloaded = outer.Unloaded(winrt::auto_revoke, [raw](auto&&, auto&&) {
    std::weak_ptr<HybridNavigationSplit> weak = raw->owner.lock();
    winrt::Microsoft::UI::Dispatching::DispatcherQueue::GetForCurrentThread().TryEnqueue([weak] {
      auto self = weak.lock();
      if (self == nullptr || SheetHost::inWindow(self->_native->element)) {
        return;
      }
      try {
        self->closeInspectorSheet();
      } catch (...) {
        report();
      }
    });
  });

  _native->element = outer;
  _native->surface = outer;
  _native->extension = state;
  setUsesSystemBackground(true);
  updateBar();
}

HybridNavigationSplit::~HybridNavigationSplit() {
  // Any thread, before ~WinView hands the XAML to the UI thread. The inspector's sheet goes with its own deleter.
  if (_native != nullptr && _native->extension != nullptr) {
    std::static_pointer_cast<SplitNative>(_native->extension)->owner.clear();
  }
}

// ------------------------------------------------------------------------------------------- Properties
void HybridNavigationSplit::setPrefersCollapsed(bool prefersCollapsed) {
  _prefersCollapsed = prefersCollapsed;
  evaluateCollapsed();
}

void HybridNavigationSplit::setPreferredDisplayMode(SplitDisplayMode mode) {
  _preferredDisplayMode = mode;
  if (!_collapsed) {
    // Also where the sidebar shows: beside the detail or over it.
    setSidebarHidden(mode == SplitDisplayMode::DETAILONLY);
  }
}

void HybridNavigationSplit::setPreferredSplitBehavior(SplitBehavior behavior) {
  _preferredSplitBehavior = behavior;
  const auto focus = sidebarFocus();
  updateColumns();
  moveSidebarFocus(focus);
  reportDisplayMode();
  replaceInspector();
}

HybridNavigationSplit::SidebarPlacement HybridNavigationSplit::sidebarPlacement() const {
  // sidebarOverDetail puts it over the detail whatever the behavior says; otherwise the behavior does (automatic: tile).
  if (_preferredDisplayMode == SplitDisplayMode::SIDEBAROVERDETAIL || _preferredSplitBehavior == SplitBehavior::OVERLAY) {
    return SidebarPlacement::Over;
  }
  return _preferredSplitBehavior == SplitBehavior::DISPLACE ? SidebarPlacement::Displacing : SidebarPlacement::Beside;
}

void HybridNavigationSplit::setShowsSidebarToggle(bool showsSidebarToggle) {
  _showsSidebarToggle = showsSidebarToggle;
  updateBar();
}

void HybridNavigationSplit::setPreferredSidebarWidth(const std::optional<double>& width) {
  _preferredSidebarWidth = width;
  updateColumns();
  replaceInspector();
}

void HybridNavigationSplit::setMinimumSidebarWidth(const std::optional<double>& width) {
  _minimumSidebarWidth = width;
  evaluateCollapsed();
  updateColumns();
  replaceInspector();
}

void HybridNavigationSplit::setMaximumSidebarWidth(const std::optional<double>& width) {
  _maximumSidebarWidth = width;
  updateColumns();
  replaceInspector();
}

void HybridNavigationSplit::setInspectorVisible(bool inspectorVisible) {
  _inspectorVisible = inspectorVisible;
  scheduleUpdate();
}

void HybridNavigationSplit::setPreferredInspectorWidth(const std::optional<double>& width) {
  _preferredInspectorWidth = width;
  updateColumns();
  replaceInspector();
}

void HybridNavigationSplit::setMinimumDetailWidth(const std::optional<double>& width) {
  _minimumDetailWidth = width;
  evaluateCollapsed();
  replaceInspector();
}

double HybridNavigationSplit::sidebarColumnWidth() const {
  const double minimum = std::max(120.0, _minimumSidebarWidth.value_or(kMinimumSidebarWidth));
  const double maximum = std::max(minimum, _maximumSidebarWidth.value_or(kMaximumSidebarWidth));
  return std::clamp(_preferredSidebarWidth.value_or(std::max(minimum, kDefaultSidebarWidth)), minimum, maximum);
}

double HybridNavigationSplit::inspectorColumnWidth() const {
  if (_preferredInspectorWidth.has_value()) {
    return std::max(180.0, *_preferredInspectorWidth);
  }
  return kDefaultInspectorWidth;
}

double HybridNavigationSplit::minimumDetail() const {
  return _minimumDetailWidth.has_value() ? std::max(180.0, *_minimumDetailWidth) : kMinimumDetailWidth;
}

// ------------------------------------------------------------------------------------------- Listeners
void HybridNavigationSplit::attachTo(const std::shared_ptr<renderer::HybridViewControllerSpec>&) {
  // The split lives in the parent controller's view tree already.
  scheduleUpdate();
}

void HybridNavigationSplit::removeFromParent() {
  closeInspectorSheet();
}

ListenerSubscription HybridNavigationSplit::addOnCollapsedChangedListener(const Callback<void(bool)>& listener) {
  return subscribe(_collapsedListeners, _nextListener++, listener);
}

ListenerSubscription HybridNavigationSplit::addOnPopListener(const Callback<void(double)>& listener) {
  return subscribe(_popListeners, _nextListener++, listener);
}

ListenerSubscription HybridNavigationSplit::addOnDisplayModeChangedListener(const Callback<void(SplitDisplayMode)>& listener) {
  return subscribe(_displayModeListeners, _nextListener++, listener);
}

ListenerSubscription HybridNavigationSplit::addOnInspectorHiddenListener(const Callback<void()>& listener) {
  return subscribe(_inspectorHiddenListeners, _nextListener++, listener);
}

void HybridNavigationSplit::restoreScreens() {
  _popped.clear();
  scheduleUpdate();
}

void HybridNavigationSplit::showSidebar() {
  if (!_collapsed) {
    setSidebarHidden(false);
  }
}

void HybridNavigationSplit::hideSidebar() {
  if (!_collapsed) {
    setSidebarHidden(true);
  }
}

// ------------------------------------------------------------------------------------------- Screens
std::vector<std::shared_ptr<HybridNavigationScreen>> HybridNavigationSplit::screens() const {
  std::vector<std::shared_ptr<HybridNavigationScreen>> result;
  for (const auto& child : children()) {
    if (auto screen = std::dynamic_pointer_cast<HybridNavigationScreen>(child)) {
      result.push_back(screen);
    }
  }
  return result;
}

std::vector<std::shared_ptr<HybridNavigationScreen>> HybridNavigationSplit::routes() const {
  const auto all = screens();
  std::vector<std::shared_ptr<HybridNavigationScreen>> result;
  for (size_t index = 2; index < all.size(); ++index) {
    const bool popped = std::any_of(_popped.begin(), _popped.end(), [&](const auto& weak) { return weak.lock() == all[index]; });
    if (!popped) {
      result.push_back(all[index]);
    }
  }
  return result;
}

std::shared_ptr<HybridNavigationScreen> HybridNavigationSplit::sidebarScreen() const {
  const auto all = routes();
  return _collapsed || all.empty() ? nullptr : all.front();
}

std::vector<std::shared_ptr<HybridNavigationScreen>> HybridNavigationSplit::detailScreens() const {
  auto all = routes();
  if (!_collapsed && !all.empty()) {
    all.erase(all.begin());
  }
  if (all.empty()) {
    // Nothing opened from the sidebar: the placeholder shows in its place.
    const auto children = screens();
    if (!children.empty()) {
      all.push_back(children.front());
    }
  }
  return all;
}

bool HybridNavigationSplit::inspectorInColumn() const {
  return splitNative(*_native).inspectorPane.screen.lock() != nullptr;
}

bool HybridNavigationSplit::inspectorInSheet() const {
  return _inspectorSheet != nullptr && _inspectorSheet->isOpen();
}

double HybridNavigationSplit::sidebarWidth() const {
  const auto& state = splitNative(*_native);
  return state.sidebar.Visibility() == mux::Visibility::Visible ? state.sidebar.ActualWidth() : 0;
}

double HybridNavigationSplit::detailWidth() const {
  return splitNative(*_native).detail.ActualWidth();
}

bool HybridNavigationSplit::sidebarAboveDetail() const {
  const auto& state = splitNative(*_native);
  return state.sidebar.Visibility() == mux::Visibility::Visible && controls::Grid::GetColumnSpan(state.sidebar) == 3;
}

double HybridNavigationSplit::detailShift() const {
  return splitNative(*_native).detail.Translation().x;
}

bool HybridNavigationSplit::scrimShown() const {
  const auto& scrim = splitNative(*_native).scrim;
  return scrim.Visibility() == mux::Visibility::Visible && scrim.Background() != nullptr;
}

double HybridNavigationSplit::inspectorWidth() const {
  const auto& state = splitNative(*_native);
  return state.inspector.Visibility() == mux::Visibility::Visible ? state.inspector.ActualWidth() : 0;
}

void HybridNavigationSplit::childrenChanged() {
  // React's list is the truth again: a screen popped natively is gone from it.
  std::erase_if(_popped, [this](const auto& weak) {
    auto screen = weak.lock();
    const auto all = screens();
    return screen == nullptr || std::find(all.begin(), all.end(), screen) == all.end();
  });
  scheduleUpdate();
}

void HybridNavigationSplit::removeChildElement(uint32_t, WinView& child) {
  auto& state = splitNative(*_native);
  for (auto* pane : {&state.sidebarPane, &state.inspectorPane}) {
    if (pane->screen.lock().get() == &child) {
      pane->clear();
    }
  }
  if (_inspectorSheet != nullptr && _sheetScreen.lock().get() == &child) {
    closeInspectorSheet();
  }
  detach(child.native().element);
}

void HybridNavigationSplit::screenMetadataChanged() {
  scheduleUpdate();
}

void HybridNavigationSplit::scheduleUpdate() {
  // Once React's commit is done, so the screens it moves in one commit move once.
  if (_updateScheduled) {
    return;
  }
  _updateScheduled = true;
  std::weak_ptr<HybridNavigationSplit> weak = std::dynamic_pointer_cast<HybridNavigationSplit>(shared_from_this());
  winrt::Microsoft::UI::Dispatching::DispatcherQueue::GetForCurrentThread().TryEnqueue([weak] {
    if (auto self = weak.lock()) {
      self->_updateScheduled = false;
      try {
        self->update();
        // A collapse or expansion, told once the screens moved (not from inside the frame change that caused it).
        if (self->_reportedCollapsed != self->_collapsed) {
          self->_reportedCollapsed = self->_collapsed;
          notify(self->_collapsedListeners, self->_collapsed);
          if (!self->_collapsed) {
            self->reportDisplayMode();
          }
        }
      } catch (...) {
        report();
      }
    }
  });
}

void HybridNavigationSplit::update() {
  auto& state = splitNative(*_native);
  auto panel = _native->panel;
  // Moving a screen between columns takes its focused element out of the tree: focus goes back to it afterwards.
  const auto focused = focusedIn(state.outer);
  // And a sidebar that comes over the detail here (expanding from collapsed with sidebarOverDetail) takes focus.
  const auto sidebarFocused = sidebarFocus();
  const auto sidebar = sidebarScreen();
  const auto details = detailScreens();
  const auto all = screens();
  const auto inspector = all.size() > 1 ? all[1] : nullptr;
  // As iOS (and UIKit's showDetailViewController): a screen newly shown in the detail column, one opened from the sidebar
  // or pushed in the detail, takes the place of a sidebar over the detail. Not one a pop shows (UIKit's pop leaves the
  // primary column alone), not the placeholder, and not the ones there when the split was first placed in the window
  // (it mounts with its sidebar over them).
  const auto top = details.empty() ? nullptr : details.back();
  const bool shownBefore = std::any_of(_shownDetails.begin(), _shownDetails.end(), [&](const auto& shown) { return shown.lock() == top; });
  const bool inWindow = SheetHost::inWindow(_native->element);
  const bool hideOver = !_collapsed && !_sidebarHidden && sidebar != nullptr && routes().size() > 1 && top != nullptr && !shownBefore &&
                        sidebarPlacement() == SidebarPlacement::Over && inWindow && _placedInWindow;
  _shownDetails.assign(details.begin(), details.end());
  _placedInWindow = _placedInWindow || inWindow;
  if (hideOver) {
    _sidebarHidden = true;
  }

  // Out of the detail column first: what moved to the sidebar or the inspector, and what left.
  auto children = panel.Children();
  for (int32_t index = static_cast<int32_t>(children.Size()) - 1; index >= 0; --index) {
    const auto element = children.GetAt(static_cast<uint32_t>(index));
    if (!std::any_of(details.begin(), details.end(), [&](const auto& screen) { return screen->native().element == element; })) {
      children.RemoveAt(static_cast<uint32_t>(index));
    }
  }
  state.sidebarPane.show(sidebar);
  uint32_t position = 0;
  for (const auto& screen : details) {
    const auto element = screen->native().element;
    uint32_t index = 0;
    if (children.IndexOf(element, index)) {
      if (index != position) {
        children.Move(index, position);
      }
    } else {
      detach(element);
      children.InsertAt(position, element);
    }
    element.Visibility(screen == details.back() ? mux::Visibility::Visible : mux::Visibility::Collapsed);
    screen->controller()->setSize(panel.ActualWidth(), panel.ActualHeight());
    ++position;
  }
  // The screens that are nowhere now (the inspector while hidden) keep no stale place.
  for (const auto& screen : all) {
    const bool placed = screen == sidebar || screen == inspector || std::find(details.begin(), details.end(), screen) != details.end();
    if (!placed) {
      const auto element = screen->native().element;
      if (mux::Media::VisualTreeHelper::GetParent(element) != nullptr && SheetHost::sheetLayer(element) == 0) {
        detach(element);
      }
    }
  }
  updateInspector();
  updateColumns();
  updateBar();
  restoreFocus(*this, focused);
  moveSidebarFocus(sidebarFocused);
  // Also where the sidebar first comes over the detail: preferredDisplayMode set before the split had its screens
  // (on mount) reported the mode without them.
  reportDisplayMode();
}

bool HybridNavigationSplit::inspectorFits() const {
  // A sidebar over the detail, or one that moves it over, takes none of its width.
  const bool sidebarShown = !_collapsed && !_sidebarHidden && sidebarScreen() != nullptr && sidebarPlacement() == SidebarPlacement::Beside;
  const double sidebar = sidebarShown ? sidebarColumnWidth() + 1 : 0;
  return _width <= 0 || _width - sidebar - inspectorColumnWidth() - 1 >= minimumDetail();
}

void HybridNavigationSplit::replaceInspector() {
  if (_inspectorVisible && inspectorFits() != _inspectorFitted) {
    scheduleUpdate();
  }
}

void HybridNavigationSplit::closeInspectorSheet() {
  if (auto sheet = std::move(_inspectorSheet)) {
    sheet->close(false, [sheet] {});
  }
}

void HybridNavigationSplit::updateInspector() {
  auto& state = splitNative(*_native);
  const auto all = screens();
  const auto inspector = all.size() > 1 ? all[1] : nullptr;
  if (!_inspectorVisible || inspector == nullptr) {
    state.inspectorPane.clear();
    if (auto sheet = std::move(_inspectorSheet)) {
      sheet->close(true, [sheet] {});
    }
    if (inspector != nullptr && SheetHost::sheetLayer(inspector->native().element) == 0) {
      detach(inspector->native().element);
    }
    updateColumns();
    return;
  }
  const std::string title = inspector->getTitle().value_or("");
  state.inspectorTitle.Text(renderer::toHString(title));
  _inspectorFitted = inspectorFits();
  if (!_collapsed && _inspectorFitted) {
    // In its column: a sheet it was in closes without taking it along.
    closeInspectorSheet();
    state.inspectorPane.show(inspector);
    updateColumns();
    return;
  }
  // Where no column fits (collapsed, or the detail would get narrower than its minimum), in a sheet, as on iOS.
  state.inspectorPane.clear();
  updateColumns();
  renderer::SheetOptions options{title, true, inspector->getHeaderTintColor(), std::nullopt, false, std::nullopt};
  if (_inspectorSheet != nullptr && _inspectorSheet->isOpen()) {
    _inspectorSheet->setOptions(options);
    return;
  }
  if (!SheetHost::inWindow(_native->element)) {
    return;
  }
  auto sheet = SheetHost::create(_native->element);
  if (sheet == nullptr) {
    return;
  }
  sheet->setOptions(options);
  std::weak_ptr<HybridNavigationSplit> weakSplit = std::dynamic_pointer_cast<HybridNavigationSplit>(shared_from_this());
  sheet->setOnDismissRequest([weakSplit] {
    if (auto split = weakSplit.lock()) {
      split->inspectorClosedByUser();
    }
  });
  std::weak_ptr<HybridNavigationScreen> weakScreen = inspector;
  _inspectorSheet = sheet;
  _sheetScreen = inspector;
  sheet->show(
      inspector->native().element,
      [weakScreen](double width, double height) {
        if (auto screen = weakScreen.lock()) {
          screen->controller()->setSize(width, height);
        }
      },
      true, nullptr);
}

void HybridNavigationSplit::updateColumns() {
  auto& state = splitNative(*_native);
  const bool sidebarShown = !_collapsed && !_sidebarHidden && sidebarScreen() != nullptr;
  const auto pixels = [](double width) { return mux::GridLengthHelper::FromPixels(width); };
  const auto placement = sidebarPlacement();
  // Over the detail, or moving it over: the sidebar takes no column. It lies over the detail's left edge, on the system
  // background with a divider at its right, and the detail keeps its width (moved over by the sidebar's, displacing).
  const bool beside = sidebarShown && placement == SidebarPlacement::Beside;
  const bool above = sidebarShown && !beside;
  const double width = sidebarColumnWidth();
  state.sidebar.Visibility(sidebarShown ? mux::Visibility::Visible : mux::Visibility::Collapsed);
  state.sidebarDivider.Visibility(sidebarShown ? mux::Visibility::Visible : mux::Visibility::Collapsed);
  state.sidebarColumn.Width(pixels(beside ? width : 0));
  state.sidebarDividerColumn.Width(pixels(beside ? 1 : 0));
  controls::Grid::SetColumnSpan(state.sidebar, above ? 3 : 1);
  controls::Grid::SetColumnSpan(state.sidebarDivider, above ? 3 : 1);
  controls::Canvas::SetZIndex(state.sidebar, above ? 2 : 0);
  controls::Canvas::SetZIndex(state.sidebarDivider, above ? 2 : 0);
  state.sidebar.HorizontalAlignment(above ? mux::HorizontalAlignment::Left : mux::HorizontalAlignment::Stretch);
  state.sidebar.Width(above ? width : std::numeric_limits<double>::quiet_NaN());
  state.sidebarDivider.HorizontalAlignment(above ? mux::HorizontalAlignment::Left : mux::HorizontalAlignment::Stretch);
  state.sidebarDivider.Width(above ? 1 : std::numeric_limits<double>::quiet_NaN());
  state.sidebarDivider.Margin(mux::Thickness{above ? width : 0, 0, 0, 0});
  if (above) {
    state.sidebar.Background(_native->surface.Background());
  } else {
    state.sidebar.ClearValue(controls::Panel::BackgroundProperty());
  }
  state.scrim.Visibility(above ? mux::Visibility::Visible : mux::Visibility::Collapsed);
  // Over the detail: the sidebar's own close button, and the detail bar's buttons under the scrim out of the tab order.
  state.closeSidebar.Visibility(above ? mux::Visibility::Visible : mux::Visibility::Collapsed);
  state.sidebarTitle.Margin(mux::Thickness{16, 14, above ? 56.0 : 16.0, 10});
  state.toggle.IsTabStop(!above);
  state.back.IsTabStop(!above);
  // Tab goes round the sidebar over the detail, as in a dialog.
  state.sidebar.TabFocusNavigation(above ? mux::Input::KeyboardNavigationMode::Cycle : mux::Input::KeyboardNavigationMode::Local);
  // The scrim dims the detail under a sidebar over it; moved over, the detail is not covered, and the scrim is clear: at
  // opacity 0, which still takes the tap (its theme brush stays, which a transparent one in its place would end).
  const bool displacing = placement == SidebarPlacement::Displacing;
  state.scrim.Opacity(displacing ? 0 : 1);
  state.scrim.Margin(mux::Thickness{displacing ? width + 1 : 0, 0, 0, 0});
  const bool displaced = above && placement == SidebarPlacement::Displacing;
  state.detail.Translation({displaced ? static_cast<float>(width + 1) : 0.0f, 0, 0});
  state.outer.Clip(displaced ? clipTo(_width, frame().height) : nullptr);
  const bool inspectorShown = state.inspectorPane.screen.lock() != nullptr;
  state.inspector.Visibility(inspectorShown ? mux::Visibility::Visible : mux::Visibility::Collapsed);
  state.inspectorDivider.Visibility(inspectorShown ? mux::Visibility::Visible : mux::Visibility::Collapsed);
  state.inspectorColumn.Width(pixels(inspectorShown ? inspectorColumnWidth() : 0));
  state.inspectorDividerColumn.Width(pixels(inspectorShown ? 1 : 0));
  if (const auto sidebar = sidebarScreen()) {
    state.sidebarTitle.Text(renderer::toHString(sidebar->getTitle().value_or("")));
    state.sidebarTitle.Visibility(sidebar->getHeaderShown() ? mux::Visibility::Visible : mux::Visibility::Collapsed);
  }
}

void HybridNavigationSplit::updateBar() {
  auto& state = splitNative(*_native);
  const auto details = detailScreens();
  const auto top = details.empty() ? nullptr : details.back();
  const bool toggle = _showsSidebarToggle && !_collapsed && sidebarScreen() != nullptr;
  // As the stack: a detail screen with its header hidden shows no Back button (the keys and the mouse still go back).
  const bool canGoBack = details.size() > 1 && (top == nullptr || top->getHeaderShown());
  const bool header = top == nullptr || top->getHeaderShown();
  state.toggle.Visibility(toggle ? mux::Visibility::Visible : mux::Visibility::Collapsed);
  const auto toggleName = winrt::hstring(_sidebarHidden ? L"Show sidebar" : L"Hide sidebar");
  mux::Automation::AutomationProperties::SetName(state.toggle, toggleName);
  controls::ToolTipService::SetToolTip(state.toggle, winrt::box_value(toggleName));
  state.back.Visibility(canGoBack ? mux::Visibility::Visible : mux::Visibility::Collapsed);
  state.title.Text(renderer::toHString(header && top != nullptr ? top->getTitle().value_or("") : std::string()));
  state.bar.Visibility(toggle || canGoBack || header ? mux::Visibility::Visible : mux::Visibility::Collapsed);
  if (const auto tint = top == nullptr ? std::nullopt : top->getHeaderTintColor()) {
    const auto brush = renderer::toBrush(*tint);
    state.title.Foreground(brush);
    state.back.Foreground(brush);
    state.toggle.Foreground(brush);
  } else {
    state.title.ClearValue(controls::TextBlock::ForegroundProperty());
    state.back.ClearValue(controls::Control::ForegroundProperty());
    state.toggle.ClearValue(controls::Control::ForegroundProperty());
  }
}

void HybridNavigationSplit::themeChanged() {
  WinView::themeChanged();
  // A sidebar over the detail has the split's background, which changed with the theme.
  updateColumns();
}

// ------------------------------------------------------------------------------------------- Collapse and display mode
void HybridNavigationSplit::frameChanged() {
  // The frame, not the grid's size: fixed columns wider than the frame would make the grid report their width.
  const auto& frame = this->frame();
  auto& state = splitNative(*_native);
  state.outer.Width(frame.width);
  state.outer.Height(frame.height);
  sizeChanged(frame.width);
  if (state.outer.Clip() != nullptr) {
    // The detail moved over by the sidebar goes past the split's right edge: the split shows only its own frame.
    state.outer.Clip(clipTo(frame.width, frame.height));
  }
}

void HybridNavigationSplit::sizeChanged(double width) {
  _width = width;
  evaluateCollapsed();
  replaceInspector();
}

void HybridNavigationSplit::evaluateCollapsed() {
  const double minimumSidebar = std::max(120.0, _minimumSidebarWidth.value_or(kMinimumSidebarWidth));
  setCollapsed(_prefersCollapsed || (_width > 0 && _width < minimumSidebar + minimumDetail()));
}

void HybridNavigationSplit::setCollapsed(bool collapsed) {
  if (_collapsed == collapsed) {
    return;
  }
  _collapsed = collapsed;
  if (!collapsed) {
    _sidebarHidden = _preferredDisplayMode == SplitDisplayMode::DETAILONLY;
  }
  // The screens move, and the listeners hear of it, once the frame change (from inside layout) is over.
  scheduleUpdate();
}

void HybridNavigationSplit::setSidebarHidden(bool hidden) {
  if (_collapsed) {
    return;
  }
  const auto focus = sidebarFocus();
  _sidebarHidden = hidden;
  updateColumns();
  updateBar();
  moveSidebarFocus(focus);
  reportDisplayMode();
  replaceInspector();
}

HybridNavigationSplit::SidebarFocus HybridNavigationSplit::sidebarFocus() const {
  const auto& state = splitNative(*_native);
  const auto focused = focusedIn(state.outer);
  return {sidebarAboveDetail(), focused != nullptr && within(focused, state.sidebar)};
}

void HybridNavigationSplit::moveSidebarFocus(const SidebarFocus& before) {
  auto& state = splitNative(*_native);
  const bool over = sidebarAboveDetail();
  if (over && !before.over) {
    // Shown over the detail (or put over it): focus goes into it, as into a dialog, once it is laid out.
    std::weak_ptr<HybridNavigationSplit> weak = std::dynamic_pointer_cast<HybridNavigationSplit>(shared_from_this());
    state.outer.DispatcherQueue().TryEnqueue([weak] {
      auto self = weak.lock();
      if (self == nullptr || !self->sidebarAboveDetail()) {
        return;
      }
      auto& state = splitNative(*self->_native);
      if (auto first = mux::Input::FocusManager::FindFirstFocusableElement(state.sidebar).try_as<mux::UIElement>()) {
        first.Focus(mux::FocusState::Programmatic);
      }
    });
  } else if (before.over && !over && before.inSidebar && !_collapsed) {
    // Hidden with focus in it: focus goes to the toggle that shows it again, or else into the detail's top screen.
    if (state.toggle.Visibility() == mux::Visibility::Visible && state.toggle.Focus(mux::FocusState::Programmatic)) {
      return;
    }
    const auto details = detailScreens();
    if (!details.empty()) {
      if (auto first = mux::Input::FocusManager::FindFirstFocusableElement(details.back()->native().element).try_as<mux::UIElement>()) {
        first.Focus(mux::FocusState::Programmatic);
      }
    }
  }
}

void HybridNavigationSplit::reportDisplayMode() {
  if (_collapsed) {
    return;
  }
  const bool over = sidebarPlacement() == SidebarPlacement::Over && sidebarScreen() != nullptr;
  const auto mode = _sidebarHidden ? SplitDisplayMode::DETAILONLY : over ? SplitDisplayMode::SIDEBAROVERDETAIL : SplitDisplayMode::SIDEBARBESIDEDETAIL;
  if (mode == _displayMode) {
    return;
  }
  _displayMode = mode;
  notify(_displayModeListeners, mode);
}

// ------------------------------------------------------------------------------------------- Back and the inspector
bool HybridNavigationSplit::goBack() {
  // The top screen's header only decides whether the Back button shows; not under a sheet.
  const auto details = detailScreens();
  if (details.size() < 2 || SheetHost::covered(_native->element)) {
    return false;
  }
  // Popped here first, as iOS pops before telling JS; JS then removes the screen, or asks to restore it. The screen
  // under it is shown already, as UIKit's pop leaves it: going back hides no sidebar.
  _popped.push_back(details.back());
  update();
  notifyPop(1);
  return true;
}

void HybridNavigationSplit::inspectorClosedByUser() {
  _inspectorVisible = false;
  updateInspector();
  notify(_inspectorHiddenListeners);
}

void HybridNavigationSplit::notifyPop(size_t count) {
  if (count > 0) {
    notify(_popListeners, static_cast<double>(count));
  }
}

} // namespace margelo::nitro::navigation
