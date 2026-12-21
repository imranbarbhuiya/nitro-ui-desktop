#pragma once

#include <NitroUIRenderer/HybridFontsSpec.hpp>
#include <filesystem>
#include <string>

namespace margelo::nitro::renderer {

/**
 Fonts for `Text.font`: the `.ttf` and `.otf` files the bundler packages (`assets/<name>.dataset/font.<ext>` next to
 the executable, in Debug and Release), and fonts registered at run time. UI thread only.
 */
class HybridFonts final : public HybridFontsSpec {
public:
  HybridFonts() = delete;

  /** Makes the font in `data` available as `name`. Throws if `data` is not a TrueType or OpenType font. */
  static void registerFont(const std::string& name, const ArrayBuffer& data);

  /**
   Where `registerFont` keeps its copies: `registered-fonts` in the package's LocalState folder (`ms-appdata:///local/`)
   when the app has package identity, as an installed MSIX's own folder is read-only; next to the executable
   (`ms-appx:///`) otherwise.
   */
  static std::filesystem::path registeredFontsDirectory();

  /** How a label selects a font: XAML's `FontFamily` source (`<file URI>#<family>`) and the face's weight and style. */
  struct Face {
    std::wstring family;
    uint16_t weight = 400;
    bool italic = false;
  };
  /** The face of the registered or bundled font `name`. Throws for a name with no font. */
  static Face resolve(const std::string& name);
};

} // namespace margelo::nitro::renderer
