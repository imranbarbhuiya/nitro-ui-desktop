#include "Attachment.hpp"
#include "NativeWindow.hpp"
#include <NitroUIErrors/UncaughtErrorReporter.hpp>
#include <NitroUIRenderer/HybridWindow.hpp>
#include <winrt/Windows.UI.Core.h>
#include <utility>

namespace margelo::nitro::desktop {
namespace mux = winrt::Microsoft::UI::Xaml;

struct AttachmentFocus {
  winrt::weak_ref<mux::FrameworkElement> target;
  winrt::Windows::Foundation::IInspectable tabStop{nullptr}, visuals{nullptr};
  mux::UIElement::GotFocus_revoker got;
  mux::UIElement::LostFocus_revoker lost;
  mux::FrameworkElement::Loaded_revoker loaded;
  mux::FrameworkElement::Unloaded_revoker unloaded;
  mux::UIElement::PreviewKeyDown_revoker down;
  mux::UIElement::PreviewKeyUp_revoker up;
  bool focused = false;
};

namespace {

// Match AppKit's private-use navigation and function keys. Printable keys use the unshifted layout.
std::string keyCharacter(UINT key) {
  switch (key) {
    case VK_UP: return "\uF700";
    case VK_DOWN: return "\uF701";
    case VK_LEFT: return "\uF702";
    case VK_RIGHT: return "\uF703";
    case VK_INSERT: return "\uF727";
    case VK_DELETE: return "\uF728";
    case VK_HOME: return "\uF729";
    case VK_END: return "\uF72B";
    case VK_PRIOR: return "\uF72C";
    case VK_NEXT: return "\uF72D";
    case VK_ESCAPE: return "\033";
    case VK_BACK: return "\b";
    case VK_RETURN: return "\r";
    case VK_TAB: return "\t";
    case VK_SPACE: return " ";
  }
  if (key >= VK_NUMPAD0 && key <= VK_NUMPAD9) return std::string(1, static_cast<char>('0' + key - VK_NUMPAD0));
  // MAPVK_VK_TO_CHAR reads the current layout without advancing its dead-key state.
  const UINT code = key >= VK_F1 && key <= VK_F24 ? 0xf704 + key - VK_F1 : MapVirtualKeyW(key, MAPVK_VK_TO_CHAR) & 0x7fffffff;
  if (code < 0x20 || code == 0x7f) return {};
  wchar_t character = static_cast<wchar_t>(code);
  CharLowerBuffW(&character, 1);
  return winrt::to_string(std::wstring_view(&character, 1));
}

DesktopKeyEvent keyEvent(const mux::Input::KeyRoutedEventArgs& args, bool pressed) {
  const auto status = args.KeyStatus();
  const auto scanCode = status.ScanCode | (status.IsExtendedKey && status.ScanCode ? 0xe000u : 0u);
  const auto down = [](int key) { return (GetKeyState(key) & 0x8000) != 0; };
  // As in the window's key listeners, AltGr is not a Ctrl+Alt shortcut.
  const bool altGr = down(VK_RMENU) && down(VK_LCONTROL) && !down(VK_RCONTROL) && !down(VK_LMENU) && renderer::HybridWindow::layoutHasAltGr();
  return DesktopKeyEvent(keyCharacter(static_cast<UINT>(args.Key())), scanCode, pressed && status.WasKeyDown,
                         down(VK_SHIFT), !altGr && down(VK_CONTROL), !altGr && down(VK_MENU), down(VK_LWIN) || down(VK_RWIN));
}

void handleKey(const std::weak_ptr<ViewAttachmentState>& weak, const mux::Input::KeyRoutedEventArgs& args, bool pressed) try {
  // The host's controller and menu shortcuts get first refusal. Events also tunnel through
  // ancestors of the focused control, so never take an edit or a key from a focused child.
  const auto state = weak.lock();
  if (!state || args.Handled() || !state->isFocused()) return;
  if (pressed) {
    if (auto listener = state->onKeyDown; listener && listener->callSync(keyEvent(args, true))) args.Handled(true);
  } else if (auto listener = state->onKeyUp) {
    listener->callSync(keyEvent(args, false));
  }
} catch (...) {
  nitroui::UncaughtErrorReporter::report(ErrorSource::UICallback, std::current_exception());
}

bool hasFocus(const mux::FrameworkElement& element) {
  if (!element) return false;
  const auto root = element.XamlRoot();
  return root && mux::Input::FocusManager::GetFocusedElement(root) == element && inWindowTree(element);
}

void notifyFocus(ViewAttachmentState& state, bool focused) try {
  if (auto listener = state.onFocusChange) listener->callSync(focused);
} catch (...) {
  nitroui::UncaughtErrorReporter::report(ErrorSource::UICallback, std::current_exception());
}

// GotFocus and LostFocus may arrive after Focus returns, and also bubble from children.
void syncFocus(ViewAttachmentState& state) {
  const auto current = state.focusState;
  if (!current || state.detached) return;
  const bool focused = state.isFocused();
  if (std::exchange(current->focused, focused) != focused) notifyFocus(state, focused);
}

void restore(const mux::UIElement& element, const mux::DependencyProperty& property, const winrt::Windows::Foundation::IInspectable& value) {
  if (!value || value == mux::DependencyProperty::UnsetValue()) element.ClearValue(property);
  else element.SetValue(property, value);
}

void releaseFocus(const mux::FrameworkElement& element) {
  if (!hasFocus(element)) return;
  // XAML needs a new focus target. Use the host of this window, even for an attachment
  // on the root view, and leave it out of the tab order afterwards.
  const auto host = renderer::windowHost(renderer::windowForRoot(element.XamlRoot()));
  if (!host || host == element) return;
  const auto property = mux::UIElement::IsTabStopProperty();
  const auto previous = host.ReadLocalValue(property);
  host.IsTabStop(true);
  try {
    host.Focus(mux::FocusState::Programmatic);
  } catch (...) {
    restore(host, property, previous);
    throw;
  }
  restore(host, property, previous);
}

} // namespace

void ViewAttachmentState::installFocus() {
  if (detached || !focusable || focusState) return;
  const auto owner = view.lock();
  if (!owner) return;
  const auto element = owner->native().element;
  const auto current = std::make_shared<AttachmentFocus>();
  current->target = winrt::make_weak(element);
  current->tabStop = element.ReadLocalValue(mux::UIElement::IsTabStopProperty());
  current->visuals = element.ReadLocalValue(mux::UIElement::UseSystemFocusVisualsProperty());
  const auto weak = weak_from_this();
  const auto changed = [weak](auto&&, auto&&) {
    try {
      if (auto state = weak.lock()) syncFocus(*state);
    } catch (...) {
      nitroui::UncaughtErrorReporter::report(ErrorSource::UICallback, std::current_exception());
    }
  };
  current->got = element.GotFocus(winrt::auto_revoke, changed);
  current->lost = element.LostFocus(winrt::auto_revoke, changed);
  current->loaded = element.Loaded(winrt::auto_revoke, changed);
  current->unloaded = element.Unloaded(winrt::auto_revoke, changed);
  current->down = element.PreviewKeyDown(winrt::auto_revoke, [weak](auto&&, const auto& args) { handleKey(weak, args, true); });
  current->up = element.PreviewKeyUp(winrt::auto_revoke, [weak](auto&&, const auto& args) { handleKey(weak, args, false); });
  focusState = current;
  element.UseSystemFocusVisuals(showsFocusRing);
  element.IsTabStop(true);
}

void ViewAttachmentState::removeFocus() noexcept try {
  const auto current = std::exchange(focusState, nullptr);
  if (!current) return;
  if (const auto element = current->target.get()) {
    releaseFocus(element);
    restore(element, mux::UIElement::IsTabStopProperty(), current->tabStop);
    restore(element, mux::UIElement::UseSystemFocusVisualsProperty(), current->visuals);
  }
} catch (...) {
  nitroui::UncaughtErrorReporter::report(ErrorSource::UICallback, std::current_exception());
}

void ViewAttachmentState::updateFocus() {
  if (detached) return;
  if (!focusable) {
    const bool focused = focusState && focusState->focused;
    removeFocus();
    if (focused) notifyFocus(*this, false);
  } else if (!focusState) {
    installFocus();
  } else if (const auto element = focusState->target.get()) {
    element.UseSystemFocusVisuals(showsFocusRing);
    if (showsFocusRing && hasFocus(element)) element.Focus(mux::FocusState::Keyboard);
  }
}

bool ViewAttachmentState::focus(bool fromPointer) {
  if (detached || !focusable || !focusState || view.expired()) return false;
  const auto element = focusState->target.get();
  if (!inWindowTree(element)) return false;
  if (!hasFocus(element)) {
    // Ask WinUI for its keyboard focus visual. It follows layout and high-contrast settings
    // without adding a child to NitroPanel or replacing a masked view's composition visual.
    element.Focus(showsFocusRing ? mux::FocusState::Keyboard : fromPointer ? mux::FocusState::Pointer : mux::FocusState::Programmatic);
  }
  syncFocus(*this);
  return isFocused();
}

bool ViewAttachmentState::blur() {
  if (!isFocused()) return false;
  releaseFocus(focusState->target.get());
  syncFocus(*this);
  return !isFocused();
}

bool ViewAttachmentState::isFocused() const {
  return !detached && focusable && focusState && !view.expired() && hasFocus(focusState->target.get());
}

} // namespace margelo::nitro::desktop
