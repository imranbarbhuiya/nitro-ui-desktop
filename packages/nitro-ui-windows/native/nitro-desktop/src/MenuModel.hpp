#pragma once

#include "Accelerator.hpp"
#include "Menu.hpp"
#include "WinUI.hpp"
#include <map>
#include <optional>

namespace margelo::nitro::desktop::menu {

struct Item {
  std::string id;
  std::string label;
  MenuItemType type = MenuItemType::NORMAL;
  MenuItemRole role = MenuItemRole::NONE;
  bool enabled = true;
  bool checked = false;
  std::string shortcut;
  std::optional<Accelerator> key;
  std::vector<size_t> children;
};

struct Model {
  explicit Model(const HybridDesktopMenu::OnClick& callback) : onClick(callback) {}
  HybridDesktopMenu::OnClick onClick;
  std::vector<Item> items;
  std::vector<size_t> roots;
  std::map<std::string, size_t> byId;

  void invoke(size_t index, HWND hwnd, const renderer::mux::DependencyObject& focus) const;
};

HWND activeWindow();
void closePopup(HWND owner = nullptr);
void validateLabel(const std::string& label);
std::string shortcutLabel(const Accelerator& key, const std::string& shortcut);

} // namespace margelo::nitro::desktop::menu
