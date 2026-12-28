#pragma once
#include <string>

namespace margelo::nitro::renderer {

/**
 The Segoe Fluent Icons character closest to an SF Symbol, or 0 for a symbol without one. A name that is itself one
 character of the font's private use area, such as `\uE734`, is that character.
 */
wchar_t symbolGlyph(const std::string& name);

} // namespace margelo::nitro::renderer
