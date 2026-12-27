#pragma once

#include <string>
#include <windows.h>

namespace margelo::nitro::desktop {

struct Accelerator {
  UINT modifiers;
  // Zero represents the menu key equivalent "+" which has no fixed key of its own.
  UINT key;
  bool operator==(const Accelerator&) const = default;
};

Accelerator parseAccelerator(const std::string& accelerator);

} // namespace margelo::nitro::desktop
