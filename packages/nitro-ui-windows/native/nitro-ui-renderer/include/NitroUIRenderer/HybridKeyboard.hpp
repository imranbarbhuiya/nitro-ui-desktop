#pragma once
#include <NitroUIRenderer/HybridKeyboardStub.hpp>

namespace margelo::nitro::renderer {

/**
 `Keyboard.dismiss` ends editing in the focused text input (unless `keepFocus`), which also closes the touch keyboard
 Windows shows for touch input. A desktop has no docked software keyboard, so there is nothing to animate.
 */
class HybridKeyboard final : public HybridKeyboardStub {
public:
  HybridKeyboard() = delete;
  static Promise<void> dismiss(const std::optional<KeyboardDismissOptions>& options);
};

} // namespace margelo::nitro::renderer
