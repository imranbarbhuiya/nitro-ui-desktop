// The menu of a pull-down button and of the toolbar's menu items. UI thread only.
#pragma once

#include "Controls.hpp"
#include <NitroDesktop/SelectOption.hpp>
#include <functional>
#include <vector>

namespace margelo::nitro::desktop {

/** Fills `menu` with `options`, the selected one with a check mark. `choose` hears of the index of the one picked. */
void fillOptionMenu(const controls::MenuFlyout& menu, const std::vector<SelectOption>& options, const std::optional<std::string>& selectedId,
                    const std::function<void(size_t)>& choose);

} // namespace margelo::nitro::desktop
