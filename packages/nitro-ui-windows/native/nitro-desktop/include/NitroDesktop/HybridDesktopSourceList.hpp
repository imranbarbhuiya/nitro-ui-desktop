#pragma once
#include <NitroDesktop/ControlView.hpp>
#include <NitroDesktop/HybridNativeDesktopSourceListStub.hpp>
#include <map>
#include <vector>

namespace margelo::nitro::desktop {

/**
 A WinUI ListView of the open rows, with sections, chevrons, icons and badges.
 */
class HybridDesktopSourceList final : public TintedControl<HybridNativeDesktopSourceListStub> {
public:
  HybridDesktopSourceList();

  std::vector<SourceListItem> getItems() override {
    return _items;
  }
  void setItems(const std::vector<SourceListItem>& items) override;
  std::optional<std::string> getSelectedId() override {
    return _selectedId;
  }
  void setSelectedId(const std::optional<std::string>& selectedId) override;
  std::vector<std::string> getExpandedIds() override {
    return _expandedIds;
  }
  void setExpandedIds(const std::vector<std::string>& expandedIds) override;
  bool getReorderable() override {
    return _reorderable;
  }
  void setReorderable(bool reorderable) override;
  std::vector<FlatMenuItem> getContextMenuItems() override {
    return _contextMenuItems;
  }
  void setContextMenuItems(const std::vector<FlatMenuItem>& contextMenuItems) override {
    _contextMenuItems = contextMenuItems;
  }
  void setOnSelect(const std::optional<Callback<void(const std::string&)>>& listener) override {
    _onSelect = listener;
  }
  void setOnToggleExpand(const std::optional<Callback<void(const std::string&, bool)>>& listener) override {
    _onToggleExpand = listener;
  }
  void setOnReorder(const std::optional<Callback<void(const SourceListReorderEvent&)>>& listener) override {
    _onReorder = listener;
  }
  void setOnContextMenuAction(const std::optional<Callback<void(const SourceListContextMenuEvent&)>>& listener) override {
    _onContextMenuAction = listener;
  }

protected:
  void applyEnabled() override;
  void applyControlSize() override;
  void applyTint() override;
  void applyAccessibilityLabel() override;

private:
  /** One item with its place in the tree. Items whose parent is missing are at the top level. */
  struct Node {
    SourceListItem item;
    std::optional<size_t> parent;
    std::vector<size_t> children;
    /** Among the children of its parent. */
    size_t index = 0;
    /** The rows it is nested in. A section does not indent its rows. */
    int depth = 0;

    bool isSection() const {
      return item.isSection.value_or(false);
    }
  };
  /** Where a dragged row would go. */
  struct Drop {
    std::optional<size_t> parent;
    size_t index;
    /** Where the line that shows it is drawn. */
    double x;
    double y;
  };

  void rebuildTree();
  bool isOpen(size_t node) const;
  /** Makes the list's rows the open ones, and keeps those that stay. */
  void showRows();
  void showSelection();
  void updateRow(size_t node);
  void setOpen(size_t node, bool open);
  void select(size_t node);
  void selectRow(size_t node);
  /** Returns whether the key was used. */
  bool keyDown(int key);
  bool typed(wchar_t character);
  std::optional<size_t> focusedNode() const;
  std::optional<Drop> dropAt(double x, double y) const;
  void move(size_t node, std::optional<size_t> parent, size_t index);
  void openContextMenu(size_t node, double x, double y);

  std::vector<SourceListItem> _items;
  std::vector<Node> _nodes;
  std::vector<size_t> _roots;
  std::map<std::string, size_t> _nodesById;
  /** The groups that are open or closed, by id. */
  std::map<std::string, bool> _open;
  /** The nodes the list shows, from top to bottom. */
  std::vector<size_t> _rows;
  std::optional<std::string> _selectedId;
  std::vector<std::string> _expandedIds;
  std::vector<FlatMenuItem> _contextMenuItems;
  std::optional<std::string> _draggedId;
  std::wstring _typed;
  /** The row that text found. */
  std::string _typedId;
  uint64_t _typedAt = 0;
  bool _reorderable = false;
  std::optional<Callback<void(const std::string&)>> _onSelect;
  std::optional<Callback<void(const std::string&, bool)>> _onToggleExpand;
  std::optional<Callback<void(const SourceListReorderEvent&)>> _onReorder;
  std::optional<Callback<void(const SourceListContextMenuEvent&)>> _onContextMenuAction;
};

} // namespace margelo::nitro::desktop
