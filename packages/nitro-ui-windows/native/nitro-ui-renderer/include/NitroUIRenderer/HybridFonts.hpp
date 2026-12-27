#pragma once

#include <NitroUIRenderer/HybridFontsSpec.hpp>
#include <filesystem>
#include <memory>
#include <optional>
#include <string>

namespace margelo::nitro::renderer {

class HybridLabel;

/**
 Fonts for `Text.font`: the `.ttf` and `.otf` files the bundler packages (`assets/<name>.dataset/font.<ext>` next to
 the executable, in Debug and Release), and fonts registered at run time. UI thread only.
 */
class HybridFonts final : public HybridFontsSpec {
public:
  HybridFonts() = delete;

  /** Whether a label can show the font `name` now: the app packages it, or `registerFont` added it. */
  static bool hasFont(const std::string& name);
  /** Labels that use `name` show the system font until `registerFont` adds it or `rejectFont` says why it cannot. */
  static void expectFont(const std::string& name);
  /** Labels that wait for `name`, or use it later, report `reason`. */
  static void rejectFont(const std::string& name, const std::string& reason);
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
  /** `resolve`, or nullopt while `name` is expected: `label`'s `fontSettled` runs once it was registered or rejected. */
  static std::optional<Face> resolveFor(const std::string& name, const std::shared_ptr<HybridLabel>& label);
};

} // namespace margelo::nitro::renderer
