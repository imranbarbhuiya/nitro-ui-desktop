#pragma once

#include <string>

namespace margelo::nitro::desktop {

/** Validate a file system path before passing it to the shell's parsing APIs. */
std::wstring existingLocalPath(const std::string& path);

} // namespace margelo::nitro::desktop
