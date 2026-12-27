#include "MenuModel.hpp"
#include "MenuRoles.hpp"
#include <algorithm>
#include <stdexcept>

#undef DELETE

namespace margelo::nitro::desktop::menu {
using Role = MenuItemRole;
using Type = MenuItemType;

bool editing(Role role) {
  return role == Role::UNDO || role == Role::REDO || role == Role::CUT || role == Role::COPY ||
         role == Role::PASTE || role == Role::DELETE || role == Role::SELECTALL;
}

namespace {

std::string shortcutLabel(const Accelerator& key, const std::string& shortcut) {
  std::string text;
  if (key.modifiers & MOD_CONTROL) text += "Ctrl+";
  if (key.modifiers & MOD_ALT) text += "Alt+";
  if (key.modifiers & MOD_SHIFT) text += "Shift+";
  if (key.modifiers & MOD_WIN) text += "Win+";
  if (!key.key) return text + "+";
  if (key.key >= 'A' && key.key <= 'Z') return text + static_cast<char>(key.key);
  if (key.key >= VK_F1 && key.key <= VK_F20) return text + "F" + std::to_string(key.key - VK_F1 + 1);
  wchar_t name[64];
  const auto scan = MapVirtualKeyW(key.key, MAPVK_VK_TO_VSC_EX);
  const auto code = ((scan & 0xff) << 16) | ((scan & 0xff00) ? 1 << 24 : 0);
  if (scan && GetKeyNameTextW(code, name, 64) > 0) return text + winrt::to_string(name);
  return shortcut;
}

Item makeItem(const std::string& id, Type type, Role role, const std::optional<std::string>& label = {},
              const std::optional<std::string>& shortcut = {}) {
  Item item;
  item.id = id;
  item.type = type;
  if (type == Type::SEPARATOR) return item;
  item.role = role;
  const auto defaults = roleDefaults(role);
  item.label = label.value_or(defaults.label);
  validateLabel(item.label);
  const auto keys = shortcut.value_or(defaults.shortcut);
  if (keys.find_first_not_of(" \t") != std::string::npos) {
    item.key = parseAccelerator(keys);
    item.shortcut = shortcutLabel(*item.key, keys);
  }
  return item;
}

void insertEdit(Model& model) {
  const auto edit = model.items.size();
  model.items.push_back(makeItem({}, Type::SUBMENU, Role::NONE, "Edit"));
  model.roots.insert(model.roots.begin() + std::min<size_t>(1, model.roots.size()), edit);
  for (const auto role : {Role::UNDO, Role::REDO, Role::NONE, Role::CUT, Role::COPY, Role::PASTE,
                          Role::DELETE, Role::NONE, Role::SELECTALL}) {
    model.items[edit].children.push_back(model.items.size());
    model.items.push_back(makeItem({}, role == Role::NONE ? Type::SEPARATOR : Type::NORMAL, role));
  }
}

} // namespace

void validateLabel(const std::string& label) {
  if (label.find('\0') != std::string::npos) throw std::invalid_argument("Invalid menu label.");
}

std::shared_ptr<Model> make(const std::vector<FlatMenuItem>& items, const HybridDesktopMenu::OnClick& onClick, bool mergeEdit) {
  auto model = std::make_shared<Model>(onClick);
  bool hasEdit = false;
  std::vector<unsigned> depths;
  // flattenMenuItems emits each parent before its children. Enforce that order to rule out cycles.
  for (const auto& source : items) {
    const auto index = model->items.size();
    auto item = makeItem(source.id, source.type, source.role.value_or(Role::NONE), source.label, source.shortcut);
    item.enabled = source.enabled.value_or(true);
    item.checked = source.checked.value_or(false);
    if (editing(item.role)) hasEdit = true;
    unsigned depth = 0;
    if (source.parentId && !source.parentId->empty()) {
      auto parent = model->byId.find(*source.parentId);
      if (parent == model->byId.end() || model->items[parent->second].type == Type::SEPARATOR) {
        throw std::invalid_argument("Invalid menu parent '" + *source.parentId + "'.");
      }
      depth = depths[parent->second] + 1;
      if (depth > 64) throw std::invalid_argument("Menu nesting exceeds 64 levels.");
      auto& group = model->items[parent->second];
      group.type = Type::SUBMENU;
      group.children.push_back(index);
    } else {
      model->roots.push_back(index);
      if (_stricmp(item.label.c_str(), "Edit") == 0) hasEdit = true;
    }
    if (item.id.empty() || !model->byId.emplace(item.id, index).second) {
      throw std::invalid_argument("Menu item IDs must be unique and nonempty: '" + item.id + "'.");
    }
    depths.push_back(depth);
    model->items.push_back(std::move(item));
  }
  if (mergeEdit && !hasEdit) insertEdit(*model);
  return model;
}

void Model::invoke(size_t index, HWND hwnd, const renderer::mux::DependencyObject& focus) const {
  const auto& item = items.at(index);
  if (!item.enabled || item.type != Type::NORMAL) return;
  if (item.role != Role::NONE) performRole(item.role, hwnd, focus);
  else onClick.callSync(item.id);
}

} // namespace margelo::nitro::desktop::menu
