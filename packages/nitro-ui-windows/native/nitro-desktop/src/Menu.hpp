#pragma once

#include <NitroDesktop/HybridDesktopMenu.hpp>
#include <windows.h>

namespace margelo::nitro::desktop::menu {

struct Model;
inline constexpr UINT trayMenuCancelled = WM_APP + 2;
std::shared_ptr<Model> make(const std::vector<FlatMenuItem>& items, const HybridDesktopMenu::OnClick& onClick, bool mergeEdit = false);
void popup(const std::shared_ptr<Model>& model, HWND owner, POINT screenPoint);
void dismiss(const std::shared_ptr<Model>& model);

// One application menu, projected into every open WinUI window. All operations run on the UI thread.
void attach(HWND hwnd, bool main = false);
void detach(HWND hwnd) noexcept;
void teardown();

} // namespace margelo::nitro::desktop::menu
