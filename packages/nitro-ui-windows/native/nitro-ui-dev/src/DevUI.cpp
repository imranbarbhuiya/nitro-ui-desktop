// The dev tools' UI: the layer they draw in (over the root window's content, or the launcher window's), the dev server
// launcher, the loading indicator, the toast, the dev menu, and the Ctrl+R / Ctrl+D / Ctrl+Shift+D shortcuts.
#include "DevHttp.hpp"
#include "DevInternal.hpp"

#include "OverlayLayers.hpp"
#include <NitroUIErrors/UncaughtErrorReporter.hpp>
#include <NitroUIRenderer/WinView.hpp>
#include <winrt/Windows.ApplicationModel.DataTransfer.h>

#include <algorithm>

namespace margelo::nitro::dev {

namespace {

namespace controls = mux::Controls;
using ui::removeElement;
using winrt::Windows::System::VirtualKey;

/** A window the dev UI draws in: its content Grid, the layer on top of it, and the shortcut handler. */
struct Surface {
  controls::Grid host{nullptr};
  controls::Grid layer{nullptr};
  /** On `host` for handled events too (see attachSurface). */
  winrt::Windows::Foundation::IInspectable keys{nullptr};
};

/**
 The server list's parts that change while it shows. It is built once each time the list opens: what the user typed in
 the text box, and the focus, stay while the error, the saved bundles or the Close button change.
 */
struct Picker {
  controls::TextBlock error{nullptr};
  controls::TextBox box{nullptr};
  controls::StackPanel saved{nullptr};
  /** What the saved bundle buttons show, to rebuild them only when that changed. */
  std::vector<std::wstring> savedLabels;
  controls::Button close{nullptr};
};

struct LauncherWindow {
  mux::Window window{nullptr};
  controls::Grid root{nullptr};
  controls::Grid panel{nullptr};
  Surface surface;
  mux::Window::Closed_revoker closed;
  /** The window was closed by this code (not the user): its Closed handler only forgets it. */
  bool closingInCode = false;
  std::optional<Picker> picker;
};

struct LauncherState {
  bool shouldAutoConnect = true;
  OpenHandler onOpen;
  std::function<void()> onClose;
  /** onOpen and onClose call into the runtime: they are dropped before it goes away. */
  bool fromJs = false;
  std::optional<std::string> attemptedURL;
  std::optional<std::wstring> errorMessage;
  /** The server list is showing. */
  bool picking = false;
  std::wstring status;
};

struct UIState {
  Surface app;
  std::optional<LauncherWindow> launcherWindow;
  std::vector<std::function<void()>> redraws;
  std::vector<winrt::Microsoft::UI::Dispatching::DispatcherQueueTimer> timers;
  LauncherState launcher;
  /** The launcher window's activations (the dev loop test checks the list does not take the foreground again). */
  uint64_t launcherActivations = 0;
  bool shutDown = false;

  controls::Border loading{nullptr};
  bool loadingShown = false;
  bool reloadMode = false;
  /** Counts loading indicators, so a delayed launcher window opens only for the one still showing. */
  uint64_t loadingGeneration = 0;

  controls::Button toast{nullptr};
  bool toastShown = false;
  std::wstring toastMessage;
  std::string toastSymbol;
  std::function<void()> toastPress;
  uint64_t toastGeneration = 0;

  controls::Border menu{nullptr};
  bool menuShown = false;
  /** What had the focus before the menu took it, to give it back when the menu goes. */
  winrt::weak_ref<mux::DependencyObject> menuReturnFocus;
  bool connected = false;
  std::optional<Callback<void()>> onSwitchServer;
};

UIState& state() {
  // Never destroyed: it holds XAML, which must not be released after the UI thread's queue is gone. shutdown() drops it.
  static auto* shared = new UIState();
  return *shared;
}

void report() {
  nitroui::UncaughtErrorReporter::report(ErrorSource::UICallback, std::current_exception());
}

template <typename Function>
void guarded(Function&& function) {
  try {
    function();
  } catch (...) {
    report();
  }
}

bool keyDown(int key) {
  return (GetKeyState(key) & 0x8000) != 0;
}

void redrawAll() {
  // Each piece re-creates its element in the current layer.
  auto& s = state();
  s.loading = nullptr;
  s.toast = nullptr;
  s.menu = nullptr;
  for (const auto& redraw : s.redraws) {
    guarded(redraw);
  }
}

void onShortcut(const mux::Input::KeyRoutedEventArgs& args) {
  const bool control = keyDown(VK_CONTROL);
  const bool shift = keyDown(VK_SHIFT);
  const bool alt = keyDown(VK_MENU);
  const auto key = args.Key();
  if (args.Handled()) {
    // The app or a focused control took the key first, and keeps it; except Escape while the dev menu is open over
    // everything (the app under it must not act on it, and the menu would stay).
    if (key == VirtualKey::Escape && !control && !alt && !shift && ui::menuVisible()) {
      ui::hideMenu();
    }
    return;
  }
  // A held key repeats: one reload, one menu toggle, one Escape per press (as Window.cpp's Escape).
  const bool shortcut = control && !alt && (key == VirtualKey::R || key == VirtualKey::D);
  if (args.KeyStatus().WasKeyDown && (shortcut || key == VirtualKey::Escape)) {
    args.Handled(shortcut);
    return;
  }
  if (control && !alt && !shift && key == VirtualKey::R) {
    args.Handled(true);
    ui::hideMenu();
    triggerReload();
  } else if (control && !alt && key == VirtualKey::D) {
    args.Handled(true);
    if (shift) {
      ui::switchServer();
    } else {
      ui::toggleMenu();
    }
  } else if (!control && !alt && !shift && key == VirtualKey::Escape) {
    if (ui::menuVisible()) {
      args.Handled(true);
      ui::hideMenu();
    } else if (errors::dismissSheet()) {
      args.Handled(true);
    }
  }
}

void attachSurface(Surface& surface, controls::Grid host) {
  surface.host = host;
  surface.layer = controls::Grid();
  surface.layer.HorizontalAlignment(mux::HorizontalAlignment::Stretch);
  surface.layer.VerticalAlignment(mux::VerticalAlignment::Stretch);
  // Above the app's content and its sheets.
  controls::Canvas::SetZIndex(surface.layer, 100000);
  mux::Automation::AutomationProperties::SetName(surface.layer, L"Dev tools");
  host.Children().Append(surface.layer);
  // Over the app's sheets: they don't take the focus back from it, and its keys are not the app's.
  renderer::setOverlayLayer(surface.layer, true);
  // Bubbling, so the app's own key listeners (and a focused control) get a key first; for handled keys too, for Escape
  // in the dev menu (onShortcut).
  surface.keys = winrt::box_value(mux::Input::KeyEventHandler(
      [](winrt::Windows::Foundation::IInspectable const&, const mux::Input::KeyRoutedEventArgs& args) { guarded([&] { onShortcut(args); }); }));
  host.AddHandler(mux::UIElement::KeyDownEvent(), surface.keys, true);
}

void detachSurface(Surface& surface) {
  if (surface.host != nullptr && surface.keys != nullptr) {
    surface.host.RemoveHandler(mux::UIElement::KeyDownEvent(), surface.keys);
  }
  surface.keys = nullptr;
  if (surface.layer != nullptr) {
    renderer::setOverlayLayer(surface.layer, false);
  }
  if (surface.host != nullptr && surface.layer != nullptr) {
    uint32_t index = 0;
    if (surface.host.Children().IndexOf(surface.layer, index)) {
      surface.host.Children().RemoveAt(index);
    }
  }
  surface.host = nullptr;
  surface.layer = nullptr;
}

double windowScale(HWND hwnd) {
  const UINT dpi = hwnd == nullptr ? 96 : GetDpiForWindow(hwnd);
  return dpi == 0 ? 1.0 : dpi / 96.0;
}

HWND windowHandle(const mux::Window& window) {
  HWND hwnd = nullptr;
  if (auto native = window.try_as<IWindowNative>()) {
    native->get_WindowHandle(&hwnd);
  }
  return hwnd;
}

void renderLauncherPanel();

void onLauncherClosed() {
  auto& s = state();
  if (!s.launcherWindow.has_value()) {
    return;
  }
  const bool byUser = !s.launcherWindow->closingInCode;
  // Forget the window after its Closed handler returned.
  auto closing = std::make_shared<LauncherWindow>(std::move(*s.launcherWindow));
  s.launcherWindow.reset();
  closing->closed.revoke();
  detachSurface(closing->surface);
  ui::after(0, [closing] {});
  if (s.shutDown || !byUser) {
    return;
  }
  if (s.launcher.picking && s.launcher.onClose) {
    auto onClose = std::move(s.launcher.onClose);
    s.launcher.attemptedURL.reset();
    s.launcher.errorMessage.reset();
    launcher::hide();
    onClose();
    return;
  }
  s.launcher.picking = false;
  s.launcher.onOpen = nullptr;
  s.launcher.onClose = nullptr;
  // Nothing else to show: closing the launcher quits, as closing the app's only window does.
  if (!ui::hasAppWindow()) {
    quitApp();
  }
}

LauncherWindow& launcherWindow() {
  auto& s = state();
  if (s.launcherWindow.has_value()) {
    return *s.launcherWindow;
  }
  LauncherWindow created;
  created.window = mux::Window();
  created.window.Title(appName() + L" – Dev Server");
  created.root = controls::Grid();
  created.root.Background(ui::brush(0xf3f3f3, 0x202020));
  created.root.RequestedTheme(ui::isDark() ? mux::ElementTheme::Dark : mux::ElementTheme::Light);
  created.panel = controls::Grid();
  created.root.Children().Append(created.panel);
  created.window.Content(created.root);
  attachSurface(created.surface, created.root);
  created.closed = created.window.Closed(winrt::auto_revoke, [](auto&&, auto&&) { guarded([] { onLauncherClosed(); }); });
  // 520 x 440 points, centred in the work area of the display the app is on.
  const HWND hwnd = windowHandle(created.window);
  const double scale = windowScale(hwnd);
  auto appWindow = created.window.AppWindow();
  const winrt::Windows::Graphics::SizeInt32 size{static_cast<int32_t>(520 * scale), static_cast<int32_t>(440 * scale)};
  appWindow.Resize(size);
  const auto area = winrt::Microsoft::UI::Windowing::DisplayArea::GetFromWindowId(appWindow.Id(), winrt::Microsoft::UI::Windowing::DisplayAreaFallback::Primary);
  if (area != nullptr) {
    const auto work = area.WorkArea();
    appWindow.Move({work.X + (work.Width - size.Width) / 2, work.Y + (work.Height - size.Height) / 2});
  }
  s.launcherWindow = std::move(created);
  renderLauncherPanel();
  ++s.launcherActivations;
  s.launcherWindow->window.Activate();
  return *s.launcherWindow;
}

void closeLauncherWindow() {
  auto& s = state();
  if (!s.launcherWindow.has_value()) {
    return;
  }
  s.launcherWindow->closingInCode = true;
  auto window = s.launcherWindow->window;
  window.Close();
  // Closed ran synchronously (onLauncherClosed); a window that did not raise it is forgotten here.
  if (s.launcherWindow.has_value()) {
    s.launcherWindow->closed.revoke();
    detachSurface(s.launcherWindow->surface);
    s.launcherWindow.reset();
  }
}

mux::Style accentStyle() {
  try {
    return winrt::unbox_value<mux::Style>(mux::Application::Current().Resources().Lookup(winrt::box_value(L"AccentButtonStyle")));
  } catch (...) {
    return nullptr;
  }
}

std::wstring wide(const std::string& text) {
  return std::wstring(winrt::to_hstring(text));
}

/**
 An address the launcher refuses, in its error and in its address box (when the list is built next): neither shows
 what may be a user name and password in it.
 */
void refuse(const std::string& input) {
  auto& s = state().launcher;
  s.attemptedURL = serverURLWithoutUserInfo(input);
  s.errorMessage = wide(redactedServerURL(input)) + L" is not a server address. Enter one like http://127.0.0.1:8081.";
}

void select(const std::string& input) {
  auto& s = state().launcher;
  const auto url = serverURL(input);
  if (!url.has_value()) {
    refuse(input);
    renderLauncherPanel();
    return;
  }
  s.attemptedURL = *url;
  // Remembered once its app ran (DevSession.cpp), not when it is picked.
  if (auto onOpen = s.onOpen) {
    onOpen(*url);
  }
}

/** The server list, built when it opens. */
void buildPicker(LauncherWindow& window) {
  auto& s = state();
  auto panel = window.panel;
  panel.Children().Clear();
  Picker picker;
  controls::StackPanel stack;
  stack.Spacing(12);
  stack.Padding(mux::Thickness{28, 24, 28, 24});
  stack.Children().Append(ui::text(L"Connect to a dev server", 20, true));
  stack.Children().Append(ui::text(L"Run `nitro-ui-windows start` in the app's folder, then connect to the address it prints.", 13));
  picker.error = ui::text(L"", 13);
  picker.error.Foreground(ui::brush(0xc42b1c, 0xff99a4));
  picker.error.IsTextSelectionEnabled(true);
  mux::Automation::AutomationProperties::SetAutomationId(picker.error, L"DevLauncherError");
  stack.Children().Append(picker.error);
  controls::TextBox box;
  box.Header(winrt::box_value(L"Server"));
  const std::string initial = s.launcher.attemptedURL.value_or(currentSession().has_value() ? currentSession()->serverURL : rememberedServerURL());
  box.Text(winrt::to_hstring(initial));
  box.PlaceholderText(L"http://127.0.0.1:8081");
  mux::Automation::AutomationProperties::SetName(box, L"Dev server URL");
  mux::Automation::AutomationProperties::SetAutomationId(box, L"DevServerURL");
  stack.Children().Append(box);
  // Weak: the box holds these handlers.
  const winrt::weak_ref<controls::TextBox> weakBox = box;
  auto connect = ui::button(L"Connect", [weakBox] {
    if (const auto box = weakBox.get()) {
      select(winrt::to_string(box.Text()));
    }
  });
  if (auto style = accentStyle()) {
    connect.Style(style);
  }
  connect.HorizontalAlignment(mux::HorizontalAlignment::Stretch);
  stack.Children().Append(connect);
  box.KeyDown([weakBox](auto&&, const mux::Input::KeyRoutedEventArgs& args) {
    if (args.Key() == VirtualKey::Enter && !args.KeyStatus().WasKeyDown) {
      args.Handled(true);
      guarded([&] {
        if (const auto box = weakBox.get()) {
          select(winrt::to_string(box.Text()));
        }
      });
    }
  });
  picker.box = box;
  picker.saved = controls::StackPanel();
  picker.saved.Spacing(12);
  stack.Children().Append(picker.saved);
  picker.close = ui::button(L"Close", [] {
    auto& launcher = state().launcher;
    auto onClose = std::move(launcher.onClose);
    launcher.attemptedURL.reset();
    launcher.errorMessage.reset();
    launcher::hide();
    if (onClose) {
      onClose();
    }
  });
  picker.close.HorizontalAlignment(mux::HorizontalAlignment::Stretch);
  stack.Children().Append(picker.close);
  controls::ScrollViewer scroller;
  scroller.Content(stack);
  panel.Children().Append(scroller);
  window.picker = std::move(picker);
  ui::focusWhenLoaded(box);
}

/** What changes while the list shows: the error, the saved bundles and whether it can be closed. Not the text box. */
void updatePicker(Picker& picker) {
  auto& s = state();
  const auto& error = s.launcher.errorMessage;
  picker.error.Text(winrt::hstring(error.value_or(L"")));
  picker.error.Visibility(error.has_value() ? mux::Visibility::Visible : mux::Visibility::Collapsed);
  picker.close.Visibility(s.launcher.onClose ? mux::Visibility::Visible : mux::Visibility::Collapsed);
  const auto saved = savedBundles();
  std::vector<std::wstring> labels;
  for (const auto& entry : saved) {
    const double megabytes = static_cast<double>(entry.size) / (1024.0 * 1024.0);
    wchar_t size[32];
    swprintf(size, std::size(size), L"%.1f MB", megabytes);
    labels.push_back(wide(redactedServerURL(entry.serverURL)) + L" · saved " + entry.savedAt + L" · " + size);
  }
  if (labels == picker.savedLabels) {
    return;
  }
  picker.savedLabels = labels;
  picker.saved.Children().Clear();
  if (saved.empty()) {
    return;
  }
  picker.saved.Children().Append(ui::text(L"Saved bundles", 14, true));
  for (size_t index = 0; index < saved.size(); ++index) {
    auto open = ui::button(labels[index], [url = saved[index].serverURL] { select(url); });
    open.HorizontalAlignment(mux::HorizontalAlignment::Stretch);
    open.HorizontalContentAlignment(mux::HorizontalAlignment::Left);
    picker.saved.Children().Append(open);
  }
}

void renderLauncherPanel() {
  auto& s = state();
  if (!s.launcherWindow.has_value()) {
    return;
  }
  auto& window = *s.launcherWindow;
  if (s.launcher.picking) {
    if (!window.picker.has_value()) {
      buildPicker(window);
    }
    updatePicker(*window.picker);
    return;
  }
  window.picker.reset();
  auto panel = window.panel;
  panel.Children().Clear();
  // The status while there is no root window: loading, or waiting for a build that works.
  controls::StackPanel stack;
  stack.Spacing(12);
  stack.Padding(mux::Thickness{28, 24, 28, 24});
  stack.VerticalAlignment(mux::VerticalAlignment::Center);
  stack.HorizontalAlignment(mux::HorizontalAlignment::Center);
  if (s.loadingShown) {
    controls::ProgressRing ring;
    ring.IsActive(true);
    ring.Width(32);
    ring.Height(32);
    stack.Children().Append(ring);
  }
  auto status = ui::text(s.launcher.status.empty() ? appName() : s.launcher.status, 14);
  status.HorizontalAlignment(mux::HorizontalAlignment::Center);
  status.TextAlignment(mux::TextAlignment::Center);
  mux::Automation::AutomationProperties::SetAutomationId(status, L"DevLauncherStatus");
  stack.Children().Append(status);
  panel.Children().Append(stack);
}

void present() {
  auto& s = state();
  if (!s.launcher.onOpen) {
    return;
  }
  ui::hideToast();
  // Showing it again while it shows (the dev client asks after each failed reconnect) keeps what was typed, and does not
  // take the foreground from the window the user went to.
  const bool opening = !s.launcher.picking || !s.launcherWindow.has_value();
  const bool created = !s.launcherWindow.has_value();
  if (opening && !created) {
    s.launcherWindow->picker.reset();
  }
  s.launcher.picking = true;
  auto& window = launcherWindow();
  renderLauncherPanel();
  if (opening && !created) {
    ++s.launcherActivations;
    window.window.Activate();
  }
  errors::updateBanner();
}

wchar_t glyph(const std::string& symbol) {
  // Segoe Fluent Icons for the SF Symbols the dev client names.
  if (symbol == "wifi.slash") {
    return 0xF384;
  }
  if (symbol == "doc.on.doc") {
    return 0xE8C8;
  }
  if (symbol.find("exclamation") != std::string::npos) {
    return 0xE7BA;
  }
  return 0xE946;
}

void drawLoading() {
  auto& s = state();
  if (!s.loadingShown) {
    return;
  }
  auto layer = ui::layer(false);
  if (layer == nullptr) {
    return;
  }
  auto hud = ui::card();
  hud.HorizontalAlignment(mux::HorizontalAlignment::Center);
  hud.VerticalAlignment(mux::VerticalAlignment::Top);
  hud.Margin(mux::Thickness{0, 44, 0, 0});
  hud.Padding(mux::Thickness{14, 8, 14, 8});
  controls::StackPanel row;
  row.Orientation(controls::Orientation::Horizontal);
  row.Spacing(8);
  controls::ProgressRing ring;
  ring.IsActive(true);
  ring.Width(16);
  ring.Height(16);
  row.Children().Append(ring);
  auto label = ui::text(s.reloadMode ? L"Loading bundle…" : L"Refreshing…", 12.5);
  row.Children().Append(label);
  hud.Child(row);
  hud.IsHitTestVisible(false);
  mux::Automation::AutomationProperties::SetAutomationId(hud, L"DevLoading");
  mux::Automation::AutomationProperties::SetName(hud, s.reloadMode ? L"Loading bundle" : L"Refreshing");
  layer.Children().Append(hud);
  s.loading = hud;
}


void drawToast() {
  auto& s = state();
  if (!s.toastShown) {
    return;
  }
  auto layer = ui::layer(true);
  if (layer == nullptr) {
    return;
  }
  controls::Button pill;
  controls::StackPanel row;
  row.Orientation(controls::Orientation::Horizontal);
  row.Spacing(8);
  controls::FontIcon icon;
  icon.FontFamily(mux::Media::FontFamily(L"Segoe Fluent Icons,Segoe MDL2 Assets"));
  icon.Glyph(winrt::hstring(std::wstring(1, glyph(s.toastSymbol))));
  icon.FontSize(14);
  row.Children().Append(icon);
  row.Children().Append(ui::text(s.toastMessage, 12, true));
  pill.Content(row);
  pill.CornerRadius(mux::CornerRadius{18, 18, 18, 18});
  pill.Padding(mux::Thickness{16, 8, 16, 8});
  pill.HorizontalAlignment(mux::HorizontalAlignment::Center);
  pill.VerticalAlignment(mux::VerticalAlignment::Top);
  pill.Margin(mux::Thickness{0, 32, 0, 0});
  mux::Automation::AutomationProperties::SetName(pill, winrt::hstring(s.toastMessage));
  mux::Automation::AutomationProperties::SetAutomationId(pill, L"DevToast");
  pill.Click([](auto&&, auto&&) {
    guarded([] {
      auto& s = state();
      auto press = std::move(s.toastPress);
      ui::hideToast();
      if (press) {
        press();
      }
    });
  });
  layer.Children().Append(pill);
  s.toast = pill;
}

std::wstring statusText(bool connected) {
  return connected ? L"● Connected" : L"○ Disconnected";
}

void drawMenu() {
  auto& s = state();
  if (!s.menuShown) {
    return;
  }
  auto layer = ui::layer(true);
  if (layer == nullptr) {
    return;
  }
  auto menu = ui::card();
  menu.HorizontalAlignment(mux::HorizontalAlignment::Center);
  menu.VerticalAlignment(mux::VerticalAlignment::Center);
  menu.Width(340);
  menu.Padding(mux::Thickness{18, 16, 18, 16});
  mux::Automation::AutomationProperties::SetName(menu, winrt::hstring(appName() + L" dev menu"));
  mux::Automation::AutomationProperties::SetAutomationId(menu, L"DevMenu");
  controls::StackPanel stack;
  stack.Spacing(10);
  stack.Children().Append(ui::text(appName() + L" dev menu", 15, true));
  auto status = ui::text(statusText(s.connected), 12, true);
  status.Foreground(s.connected ? ui::brush(0x0f7b0f, 0x6ccb5f) : ui::brush(0x9d5d00, 0xfce100));
  mux::Automation::AutomationProperties::SetAutomationId(status, L"DevMenuStatus");
  stack.Children().Append(status);
  const auto session = currentSession();
  auto server = ui::text(session.has_value() ? wide(redactedServerURL(session->serverURL)) : L"No dev server", 12);
  server.FontFamily(mux::Media::FontFamily(L"Cascadia Mono,Consolas"));
  server.Opacity(0.75);
  stack.Children().Append(server);
  const auto add = [&](const wchar_t* title, std::function<void()> action, bool enabled = true) {
    auto button = ui::button(title, std::move(action));
    button.HorizontalAlignment(mux::HorizontalAlignment::Stretch);
    button.IsEnabled(enabled);
    stack.Children().Append(button);
    return button;
  };
  auto reload = add(L"Reload app (Ctrl+R)", [] {
    ui::hideMenu();
    triggerReload();
  });
  add(L"Change dev server… (Ctrl+Shift+D)", [] { ui::switchServer(); });
  add(
      L"Copy server URL",
      [] {
        const auto session = currentSession();
        ui::hideMenu();
        if (!session.has_value()) {
          return;
        }
        winrt::Windows::ApplicationModel::DataTransfer::DataPackage package;
        package.SetText(winrt::to_hstring(session->serverURL));
        winrt::Windows::ApplicationModel::DataTransfer::Clipboard::SetContent(package);
        ui::showToast(L"Copied " + wide(redactedServerURL(session->serverURL)), "doc.on.doc", nullptr);
        const uint64_t generation = state().toastGeneration;
        // Hides only this toast, not one shown since.
        ui::after(1500, [generation] {
          if (state().toastGeneration == generation) {
            ui::hideToast();
          }
        });
      },
      session.has_value());
  add(L"Close", [] { ui::hideMenu(); });
  menu.Child(stack);
  // Escape from inside the menu, before the app around it sees the key.
  menu.KeyDown([](auto&&, const mux::Input::KeyRoutedEventArgs& args) {
    if (args.Key() == VirtualKey::Escape && !args.KeyStatus().WasKeyDown && !keyDown(VK_CONTROL) && !keyDown(VK_MENU) && !keyDown(VK_SHIFT)) {
      args.Handled(true);
      guarded([] { ui::hideMenu(); });
    }
  });
  layer.Children().Append(menu);
  s.menu = menu;
  // Focus goes in once the button is in the tree, or the key focus would stay in the app under the menu.
  ui::focusWhenLoaded(reload);
}

} // namespace

// ------------------------------------------------------------------------------------------------ ui
namespace ui {
void focusWhenLoaded(const mux::Controls::Control& control, std::function<void()> focused) {
  if (control.Focus(mux::FocusState::Programmatic)) {
    if (focused) {
      focused();
    }
    return;
  }
  auto loaded = std::make_shared<winrt::event_token>();
  *loaded = control.Loaded([loaded, focused](winrt::Windows::Foundation::IInspectable const& sender, mux::RoutedEventArgs const&) {
    const auto element = sender.as<controls::Control>();
    element.Loaded(*loaded);
    guarded([&] {
      if (element.Focus(mux::FocusState::Programmatic) && focused) {
        focused();
      }
    });
  });
}

namespace {
mux::DependencyObject focusedElement() {
  const auto current = layer(false);
  const auto root = current == nullptr ? nullptr : current.XamlRoot();
  return root == nullptr ? nullptr : mux::Input::FocusManager::GetFocusedElement(root).try_as<mux::DependencyObject>();
}
} // namespace

winrt::weak_ref<mux::DependencyObject> appFocus() {
  const auto focused = focusedElement();
  if (focused == nullptr || renderer::inOverlayLayer(focused)) {
    return {};
  }
  return winrt::make_weak(focused);
}

bool hasFocusWithin(const mux::UIElement& element) {
  if (element == nullptr) {
    return false;
  }
  for (auto node = focusedElement(); node != nullptr; node = mux::Media::VisualTreeHelper::GetParent(node)) {
    if (node == element) {
      return true;
    }
  }
  return false;
}

void restoreFocus(const winrt::weak_ref<mux::DependencyObject>& element) {
  const auto target = element.get().try_as<mux::UIElement>();
  // Not when it left the window meanwhile. Under an app sheet still open, the sheet takes it.
  if (target != nullptr && target.XamlRoot() != nullptr) {
    target.Focus(mux::FocusState::Programmatic);
  }
}

void removeElement(const mux::UIElement& element) {
  if (element == nullptr) {
    return;
  }
  // Every dev UI element is a child of a layer. Neither its logical nor its visual parent is known yet when it was
  // added in this same task (before a layout pass), so the layers are searched instead.
  auto& s = state();
  for (const auto& layer : {s.app.layer, s.launcherWindow.has_value() ? s.launcherWindow->surface.layer : controls::Grid{nullptr}}) {
    uint32_t index = 0;
    if (layer != nullptr && layer.Children().IndexOf(element, index)) {
      layer.Children().RemoveAt(index);
      return;
    }
  }
}


mux::Controls::Grid layer(bool create) {
  auto& s = state();
  if (s.shutDown) {
    return nullptr;
  }
  if (s.app.layer != nullptr) {
    return s.app.layer;
  }
  if (s.launcherWindow.has_value()) {
    return s.launcherWindow->surface.layer;
  }
  if (!create) {
    return nullptr;
  }
  return launcherWindow().surface.layer;
}

void attachAppWindow(mux::Controls::Grid host) {
  auto& s = state();
  if (s.shutDown) {
    return;
  }
  detachSurface(s.app);
  attachSurface(s.app, host);
  if (!s.launcher.picking) {
    closeLauncherWindow();
  }
  redrawAll();
}

void detachAppWindow() {
  auto& s = state();
  detachSurface(s.app);
  s.loading = nullptr;
  s.toast = nullptr;
  s.menu = nullptr;
  s.menuShown = false;
}

bool hasAppWindow() {
  return state().app.layer != nullptr;
}

void onLayerChanged(std::function<void()> redraw) {
  state().redraws.push_back(std::move(redraw));
}

void shutdown() {
  auto& s = state();
  if (s.shutDown) {
    return;
  }
  s.shutDown = true;
  for (auto& timer : s.timers) {
    timer.Stop();
  }
  s.timers.clear();
  closeLauncherWindow();
  detachSurface(s.app);
  s.loading = nullptr;
  s.toast = nullptr;
  s.menu = nullptr;
  s.toastPress = nullptr;
  s.onSwitchServer.reset();
  s.launcher.onOpen = nullptr;
  s.launcher.onClose = nullptr;
  s.redraws.clear();
  errors::shutdown();
}

bool isDark() {
  return renderer::WinContext::isDark();
}

mux::Media::Brush brush(uint32_t lightRGB, uint32_t darkRGB) {
  const uint32_t rgb = isDark() ? darkRGB : lightRGB;
  return mux::Media::SolidColorBrush(winrt::Windows::UI::Color{255, static_cast<uint8_t>(rgb >> 16), static_cast<uint8_t>((rgb >> 8) & 0xff),
                                                               static_cast<uint8_t>(rgb & 0xff)});
}

mux::Controls::Border card() {
  controls::Border border;
  border.Background(brush(0xfbfbfb, 0x2c2c2c));
  border.BorderBrush(brush(0xd1d1d1, 0x454545));
  border.BorderThickness(mux::Thickness{1, 1, 1, 1});
  border.CornerRadius(mux::CornerRadius{10, 10, 10, 10});
  border.RequestedTheme(isDark() ? mux::ElementTheme::Dark : mux::ElementTheme::Light);
  // A shadow from the translation's Z, as WinUI's flyouts have.
  border.Shadow(mux::Media::ThemeShadow());
  border.Translation({0.0f, 0.0f, 32.0f});
  return border;
}

mux::Controls::Button button(const std::wstring& title, std::function<void()> onClick) {
  controls::Button button;
  button.Content(winrt::box_value(winrt::hstring(title)));
  button.Click([onClick = std::move(onClick)](auto&&, auto&&) { guarded(onClick); });
  return button;
}

mux::Controls::TextBlock text(const std::wstring& value, double size, bool bold) {
  controls::TextBlock block;
  block.Text(winrt::hstring(value));
  block.FontSize(size);
  block.TextWrapping(mux::TextWrapping::Wrap);
  block.Foreground(brush(0x1a1a1a, 0xffffff));
  if (bold) {
    block.FontWeight(winrt::Microsoft::UI::Text::FontWeights::SemiBold());
  }
  return block;
}

void after(int milliseconds, std::function<void()> task) {
  auto& s = state();
  if (s.shutDown) {
    return;
  }
  auto timer = winrt::Microsoft::UI::Dispatching::DispatcherQueue::GetForCurrentThread().CreateTimer();
  timer.Interval(std::chrono::milliseconds(milliseconds));
  timer.IsRepeating(false);
  timer.Tick([pending = std::move(task)](const auto& sender, auto&&) mutable {
    sender.Stop();
    // Held until this Tick is over: `sender` is no reference of its own, and the task can clear `timers` (shutdown).
    const winrt::Microsoft::UI::Dispatching::DispatcherQueueTimer timer = sender;
    const auto task = std::move(pending);
    guarded(task);
    winrt::Microsoft::UI::Dispatching::DispatcherQueue::GetForCurrentThread().TryEnqueue(
      [timer] { std::erase(state().timers, timer); });
  });
  s.timers.push_back(timer);
  timer.Start();
}

void showLoading(bool reload) {
  auto& s = state();
  s.reloadMode = reload;
  removeElement(s.loading);
  s.loading = nullptr;
  s.loadingShown = true;
  const uint64_t generation = ++s.loadingGeneration;
  if (layer(false) != nullptr) {
    drawLoading();
    renderLauncherPanel();
    return;
  }
  // Before the app has a window: the launcher window shows the loading only when it takes a moment, so a quick load
  // doesn't flash a window.
  after(400, [generation] {
    auto& s = state();
    if (s.loadingShown && s.loadingGeneration == generation && layer(false) == nullptr) {
      layer(true);
      redrawAll();
    }
  });
}

void dropLoading() {
  auto& s = state();
  removeElement(s.loading);
  s.loading = nullptr;
  s.loadingShown = false;
  s.reloadMode = false;
  // The launcher window showLoading may still open (after 400 ms) does not.
  ++s.loadingGeneration;
}

void hideLoading() {
  auto& s = state();
  removeElement(s.loading);
  s.loading = nullptr;
  s.loadingShown = false;
  s.reloadMode = false;
  renderLauncherPanel();
  errors::present();
}

bool isReloading() {
  const auto& s = state();
  return s.loadingShown && s.reloadMode;
}

void showToast(const std::wstring& message, const std::string& symbol, std::function<void()> onPress) {
  auto& s = state();
  removeElement(s.toast);
  s.toast = nullptr;
  s.toastShown = true;
  s.toastMessage = message;
  s.toastSymbol = symbol;
  s.toastPress = std::move(onPress);
  ++s.toastGeneration;
  drawToast();
}

void hideToast() {
  auto& s = state();
  removeElement(s.toast);
  s.toast = nullptr;
  s.toastShown = false;
  s.toastPress = nullptr;
}

bool toastVisible() {
  return state().toastShown;
}

std::wstring toastText() {
  return state().toastShown ? state().toastMessage : std::wstring();
}

void setSwitchServerHandler(std::optional<Callback<void()>> handler) {
  auto& s = state();
  s.onSwitchServer = std::move(handler);
  if (!s.onSwitchServer.has_value()) {
    hideMenu();
  }
}

void setConnected(bool connected) {
  auto& s = state();
  s.connected = connected;
  if (s.menuShown) {
    removeElement(s.menu);
    s.menu = nullptr;
    drawMenu();
  }
}

void toggleMenu() {
  if (menuVisible()) {
    hideMenu();
    return;
  }
  auto& s = state();
  s.menuReturnFocus = appFocus();
  s.menuShown = true;
  drawMenu();
  errors::updateBanner();
}

void hideMenu() {
  auto& s = state();
  const bool hadFocus = hasFocusWithin(s.menu);
  removeElement(s.menu);
  s.menu = nullptr;
  s.menuShown = false;
  if (hadFocus) {
    restoreFocus(s.menuReturnFocus);
  }
  s.menuReturnFocus = nullptr;
  errors::updateBanner();
}

bool menuVisible() {
  return state().menuShown;
}

void switchServer() {
  auto& s = state();
  hideMenu();
  if (s.onSwitchServer.has_value()) {
    s.onSwitchServer->callAndForget();
    return;
  }
  // No dev client to ask (a reload is on its way): the native list. What it picks loads directly; a reload through the
  // client would load the client's own server, as the next runtime's client may have its handler set by then.
  launcher::show([](const std::string& url) { loadFrom(url); },
                 hasAppWindow() ? std::function<void()>([] {}) : nullptr, false);
}

LauncherProbe launcherProbe() {
  auto& s = state();
  LauncherProbe probe;
  probe.activations = s.launcherActivations;
  if (!s.launcherWindow.has_value()) {
    return probe;
  }
  probe.open = true;
  const auto& picker = s.launcherWindow->picker;
  if (picker.has_value()) {
    probe.fieldShown = true;
    probe.fieldText = std::wstring(picker->box.Text());
    probe.errorText = std::wstring(picker->error.Text());
    const auto root = picker->box.XamlRoot();
    probe.fieldFocused = root != nullptr && mux::Input::FocusManager::GetFocusedElement(root) == picker->box;
  }
  return probe;
}

} // namespace ui

// ------------------------------------------------------------------------------------------------ launcher
namespace launcher {

void show(OpenHandler onOpen, std::function<void()> onClose, bool fromJs) {
  auto& s = state().launcher;
  const bool autoConnect = s.shouldAutoConnect;
  s.shouldAutoConnect = false;
  s.errorMessage.reset();
  if (auto pending = pendingServer()) {
    pendingServer().reset();
    const std::string url = *pending;
    s.attemptedURL = url;
    onOpen(url);
    return;
  }
  if (autoConnect) {
    if (const auto launch = launchServerURL()) {
      if (const auto url = serverURL(*launch)) {
        s.attemptedURL = *url;
        onOpen(*url);
        return;
      }
      refuse(*launch);
    } else {
      const std::string url = rememberedServerURL();
      s.attemptedURL = url;
      onOpen(url);
      return;
    }
  }
  s.onOpen = std::move(onOpen);
  s.onClose = std::move(onClose);
  s.fromJs = fromJs;
  present();
}

void showWithError(const std::wstring& message, const std::string& attemptedURL, OpenHandler onOpen) {
  auto& s = state().launcher;
  s.errorMessage = message;
  s.attemptedURL = attemptedURL;
  s.onOpen = std::move(onOpen);
  s.onClose = nullptr;
  s.fromJs = false;
  present();
}

void hide() {
  auto& s = state();
  s.launcher.onOpen = nullptr;
  s.launcher.onClose = nullptr;
  s.launcher.picking = false;
  if (ui::hasAppWindow()) {
    closeLauncherWindow();
  } else {
    renderLauncherPanel();
  }
  errors::updateBanner();
}

bool visible() {
  return state().launcher.picking;
}

void setStatus(const std::wstring& status) {
  state().launcher.status = status;
  renderLauncherPanel();
}

void markAppLoaded() {
  auto& s = state().launcher;
  if (auto& session = currentSession()) {
    session->appLoaded = true;
  }
  s.attemptedURL.reset();
  s.errorMessage.reset();
}

void releaseJsCallbacks() {
  auto& s = state();
  if (s.launcher.fromJs) {
    s.launcher.fromJs = false;
    // A list the runtime opened can't open anything once it is gone: it closes (the next runtime's client opens it
    // again if it needs it).
    if (s.launcher.picking) {
      hide();
    }
    s.launcher.onOpen = nullptr;
    s.launcher.onClose = nullptr;
  }
  s.onSwitchServer.reset();
  // The toast's action may be a JS callback.
  s.toastPress = nullptr;
}

} // namespace launcher

void registerUIRedraws() {
  ui::onLayerChanged(drawLoading);
  ui::onLayerChanged(drawToast);
  ui::onLayerChanged(drawMenu);
  ui::onLayerChanged(renderLauncherPanel);
}

} // namespace margelo::nitro::dev
