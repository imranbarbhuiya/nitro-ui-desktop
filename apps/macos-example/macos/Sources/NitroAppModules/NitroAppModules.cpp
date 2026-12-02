#include "NitroAppModules.h"
#include <NitroDesktop/NitroDesktopAutolinking.hpp>
#include <mutex>

void nitroUIRegisterAppModules(void) {
  static std::once_flag once;
  std::call_once(once, [] {
    margelo::nitro::desktop::registerHybridClasses();
  });
}
