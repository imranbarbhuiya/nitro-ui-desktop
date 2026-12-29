#include "Controls.hpp"
#include "Menu.hpp"
#include "NativeWindow.hpp"
#include <NitroDesktop/HybridDesktopSourceList.hpp>
#include <winrt/Microsoft.UI.Xaml.Media.Animation.h>
#include <winrt/Windows.ApplicationModel.DataTransfer.h>
#include <winrt/Windows.System.h>
#include <algorithm>
#include <cmath>
#include <functional>

namespace margelo::nitro::desktop {
namespace {

using winrt::Windows::System::VirtualKey;
namespace transfer = winrt::Windows::ApplicationModel::DataTransfer;

constexpr double kIndent = 16;
constexpr double kChevron = 20;
constexpr double kSectionHeight = 32;
constexpr double kDisabledOpacity = 0.36;
/** How long typing goes on finding the same row, as in other Windows lists. */
constexpr uint64_t kTypingPause = 1000;

struct Row {
  controls::ListViewItem container;
  controls::Button chevron{nullptr};
  primitives::ButtonBase::Click_revoker toggled;
  /** What the row shows now. */
  std::optional<SourceListItem> shown;
};

struct SourceListParts : ControlParts {
  controls::Grid root;
  controls::ListView list;
  /** Shows where a dragged row would go. */
  controls::Border line;
  std::map<std::string, Row> rows;
  primitives::Selector::SelectionChanged_revoker selected;
  mux::UIElement::PreviewKeyDown_revoker keys;
  mux::UIElement::CharacterReceived_revoker characters;
  mux::UIElement::ContextRequested_revoker contextMenu;
  controls::ListViewBase::DragItemsStarting_revoker dragStarting;
  controls::ListViewBase::DragItemsCompleted_revoker dragCompleted;
  mux::UIElement::DragOver_revoker dragOver;
  mux::UIElement::DragLeave_revoker dragLeave;
  mux::UIElement::Drop_revoker drop;
};

double rowHeight(ControlSize size) {
  switch (size) {
    case ControlSize::MINI: return 24;
    case ControlSize::SMALL: return 28;
    case ControlSize::REGULAR: return 32;
    case ControlSize::LARGE: return 40;
  }
  return 32;
}

bool isDown(int key) {
  return GetKeyState(key) < 0;
}

/** The container's place in `root`, or nullopt while it is scrolled so far away that it is not in the tree. */
std::optional<winrt::Windows::Foundation::Rect> placeOf(const controls::ListViewItem& container, const mux::UIElement& root) {
  if (!container.IsLoaded() || mux::Media::VisualTreeHelper::GetParent(container) == nullptr) return std::nullopt;
  return container.TransformToVisual(root).TransformBounds({0, 0, static_cast<float>(container.ActualWidth()), static_cast<float>(container.ActualHeight())});
}

} // namespace

HybridDesktopSourceList::HybridDesktopSourceList() {
  auto parts = std::make_shared<SourceListParts>();
  const auto& list = parts->list;
  list.SelectionMode(controls::ListViewSelectionMode::Single);
  list.HorizontalAlignment(mux::HorizontalAlignment::Stretch);
  list.VerticalAlignment(mux::VerticalAlignment::Stretch);
  // Rows appear and go at once: they are the same rows after most changes.
  list.ItemContainerTransitions(mux::Media::Animation::TransitionCollection());
  parts->selected = list.SelectionChanged(winrt::auto_revoke, userHandler(*this, [](HybridDesktopSourceList& self, auto&&) {
    if (const auto row = indexFrom(partsOf<SourceListParts>(self).list.SelectedIndex(), self._rows.size())) self.select(self._rows[*row]);
    else self.showSelection();
  }));
  parts->keys = list.PreviewKeyDown(winrt::auto_revoke, handler(*this, [](HybridDesktopSourceList& self, const mux::Input::KeyRoutedEventArgs& args) {
    if (!self._disabled && self.keyDown(static_cast<int>(args.Key()))) args.Handled(true);
  }));
  parts->characters = list.CharacterReceived(winrt::auto_revoke, handler(*this, [](HybridDesktopSourceList& self, const mux::Input::CharacterReceivedRoutedEventArgs& args) {
    if (!self._disabled && self.typed(args.Character())) args.Handled(true);
  }));
  parts->contextMenu = parts->root.ContextRequested(winrt::auto_revoke, handler(*this, [](HybridDesktopSourceList& self, const mux::Input::ContextRequestedEventArgs& args) {
    if (self._disabled || self._contextMenuItems.empty()) return;
    auto& parts = partsOf<SourceListParts>(self);
    winrt::Windows::Foundation::Point point;
    if (args.TryGetPosition(parts.root, point)) {
      for (const auto node : self._rows) {
        const auto place = placeOf(parts.rows.at(self._nodes[node].item.id).container, parts.root);
        if (!place || point.Y < place->Y || point.Y >= place->Y + place->Height) continue;
        self.openContextMenu(node, point.X, point.Y);
        args.Handled(true);
        return;
      }
    } else if (const auto node = self.focusedNode()) {
      // Shift+F10 and the menu key: at the row that has the focus.
      if (const auto place = placeOf(parts.rows.at(self._nodes[*node].item.id).container, parts.root)) {
        self.openContextMenu(*node, place->X + kChevron, place->Y + place->Height);
        args.Handled(true);
      }
    }
  }));
  parts->dragStarting = list.DragItemsStarting(winrt::auto_revoke, handler(*this, [](HybridDesktopSourceList& self, const controls::DragItemsStartingEventArgs& args) {
    self._draggedId.reset();
    const auto& rows = partsOf<SourceListParts>(self).rows;
    const auto dragged = args.Items().Size() > 0 ? args.Items().GetAt(0) : nullptr;
    for (const auto node : self._rows) {
      const auto& id = self._nodes[node].item.id;
      const auto& container = rows.at(id).container;
      // WinUI names a row that is a ListViewItem itself by its content.
      if (self._nodes[node].isSection() || (dragged != container && dragged != container.Content())) continue;
      self._draggedId = id;
      args.Data().RequestedOperation(transfer::DataPackageOperation::Move);
      return;
    }
    args.Cancel(true);
  }));
  parts->dragCompleted = list.DragItemsCompleted(winrt::auto_revoke, handler(*this, [](HybridDesktopSourceList& self, auto&&) {
    self._draggedId.reset();
    partsOf<SourceListParts>(self).line.Visibility(mux::Visibility::Collapsed);
  }));
  // Only rows of this list are taken.
  parts->dragOver = parts->root.DragOver(winrt::auto_revoke, handler(*this, [](HybridDesktopSourceList& self, const mux::DragEventArgs& args) {
    if (!self._draggedId) return;
    auto& parts = partsOf<SourceListParts>(self);
    const auto point = args.GetPosition(parts.root);
    const auto drop = self.dropAt(point.X, point.Y);
    args.AcceptedOperation(drop ? transfer::DataPackageOperation::Move : transfer::DataPackageOperation::None);
    args.Handled(true);
    parts.line.Visibility(drop ? mux::Visibility::Visible : mux::Visibility::Collapsed);
    if (drop) parts.line.Margin({drop->x, std::max(0.0, drop->y - 1), 12, 0});
  }));
  parts->dragLeave = parts->root.DragLeave(winrt::auto_revoke, handler(*this, [](HybridDesktopSourceList& self, auto&&) {
    partsOf<SourceListParts>(self).line.Visibility(mux::Visibility::Collapsed);
  }));
  parts->drop = parts->root.Drop(winrt::auto_revoke, handler(*this, [](HybridDesktopSourceList& self, const mux::DragEventArgs& args) {
    auto& parts = partsOf<SourceListParts>(self);
    parts.line.Visibility(mux::Visibility::Collapsed);
    if (!self._draggedId) return;
    const auto point = args.GetPosition(parts.root);
    const auto drop = self.dropAt(point.X, point.Y);
    const auto dragged = self._nodesById.find(*self._draggedId);
    self._draggedId.reset();
    args.Handled(true);
    if (drop && dragged != self._nodesById.end()) self.move(dragged->second, drop->parent, drop->index);
  }));
  parts->line.Height(2);
  parts->line.IsHitTestVisible(false);
  parts->line.VerticalAlignment(mux::VerticalAlignment::Top);
  parts->line.HorizontalAlignment(mux::HorizontalAlignment::Stretch);
  parts->line.Visibility(mux::Visibility::Collapsed);
  parts->line.Style(themeStyle(L"Border", {{L"Background", L"AccentFillColorDefaultBrush"}}));
  parts->root.Children().Append(list);
  parts->root.Children().Append(parts->line);
  parts->content = parts->root;
  _minWidth = 220;
  _minHeight = rowHeight(_controlSize);
  _measuresContent = false;
  mount(parts);
}

// ---------------------------------------------------------------------------------------------------- Rows

void HybridDesktopSourceList::rebuildTree() {
  std::vector<Node> nodes;
  std::map<std::string, size_t> byId;
  for (const auto& item : _items) {
    // An id used twice has one row, as it has one selection.
    if (byId.try_emplace(item.id, nodes.size()).second) nodes.push_back(Node{item});
  }
  std::vector<size_t> roots;
  for (size_t node = 0; node < nodes.size(); ++node) {
    const auto parent = nodes[node].item.parentId ? byId.find(*nodes[node].item.parentId) : byId.end();
    if (parent != byId.end() && parent->second != node) nodes[node].parent = parent->second;
    auto& siblings = nodes[node].parent ? nodes[*nodes[node].parent].children : roots;
    nodes[node].index = siblings.size();
    siblings.push_back(node);
  }
  // Groups the user opened or closed keep that state. `expandedIds` applies to new groups.
  std::map<std::string, bool> open;
  for (const auto& node : nodes) {
    if (node.children.empty()) continue;
    const auto known = _open.find(node.item.id);
    open[node.item.id] = known != _open.end() ? known->second : std::find(_expandedIds.begin(), _expandedIds.end(), node.item.id) != _expandedIds.end();
  }
  _nodes = std::move(nodes);
  _nodesById = std::move(byId);
  _roots = std::move(roots);
  _open = std::move(open);
}

bool HybridDesktopSourceList::isOpen(size_t node) const {
  if (_nodes[node].isSection()) return true;
  const auto found = _open.find(_nodes[node].item.id);
  return found != _open.end() && found->second;
}

void HybridDesktopSourceList::showRows() {
  auto& parts = partsOf<SourceListParts>(*this);
  _rows.clear();
  // From the top level down: items that are each other's parents are not reached.
  const std::function<void(const std::vector<size_t>&, int)> append = [&](const std::vector<size_t>& siblings, int depth) {
    for (const auto node : siblings) {
      _nodes[node].depth = depth;
      _rows.push_back(node);
      if (isOpen(node)) append(_nodes[node].children, _nodes[node].isSection() ? depth : depth + 1);
    }
  };
  append(_roots, 0);
  apply([&] {
    const auto items = parts.list.Items();
    std::map<std::string, bool> wanted;
    for (const auto node : _rows) wanted[_nodes[node].item.id] = true;
    for (auto row = parts.rows.begin(); row != parts.rows.end();) {
      if (wanted.contains(row->first)) {
        ++row;
        continue;
      }
      uint32_t position = 0;
      if (items.IndexOf(row->second.container, position)) items.RemoveAt(position);
      row = parts.rows.erase(row);
    }
    // The rows that stay are moved only when their order changed, so they keep the focus.
    for (uint32_t index = 0; index < _rows.size(); ++index) {
      updateRow(_rows[index]);
      const auto& container = parts.rows.at(_nodes[_rows[index]].item.id).container;
      if (index < items.Size() && items.GetAt(index) == container) continue;
      uint32_t position = 0;
      if (items.IndexOf(container, position)) items.RemoveAt(position);
      items.InsertAt(index, container);
    }
  });
  applyInteraction();
  double height = 0;
  for (const auto node : _rows) height += _nodes[node].isSection() ? kSectionHeight : rowHeight(_controlSize) + 4;
  if (_rows.empty()) height = rowHeight(_controlSize);
  if (height != _minHeight) {
    _minHeight = height;
    contentSizeChanged();
  }
  showSelection();
}

void HybridDesktopSourceList::updateRow(size_t node) {
  auto& parts = partsOf<SourceListParts>(*this);
  const auto& entry = _nodes[node];
  const auto& item = entry.item;
  auto& row = parts.rows[item.id];
  const auto& container = row.container;
  const bool group = !entry.isSection() && !entry.children.empty();
  const bool open = isOpen(node);
  // Room for the chevron only in lists that have one.
  const bool nested = std::any_of(_nodes.begin(), _nodes.end(), [](const Node& other) { return !other.isSection() && !other.children.empty(); });
  if (row.shown != item) {
    row.shown = item;
    const auto metrics = metricsFor(_controlSize);
    container.IsTextScaleFactorEnabled(false);
    // A header is disabled so that nothing selects it, and still reads as text. `applyEnabled` dims the other rows: WinUI
    // leaves the ones that were disabled before they showed as they are.
    container.Resources().Insert(winrt::box_value(L"ListViewItemDisabledThemeOpacity"), winrt::box_value(1.0));
    container.HorizontalContentAlignment(mux::HorizontalAlignment::Stretch);
    container.IsEnabled(!entry.isSection() && !item.disabled.value_or(false));
    controls::Grid content;
    row.toggled.revoke();
    row.chevron = nullptr;
    if (entry.isSection()) {
      container.MinHeight(kSectionHeight - 4);
      container.Padding({12, 0, 12, 0});
      const auto label = textBlock(item.label, 12);
      label.FontWeight(winrt::Windows::UI::Text::FontWeight{600});
      label.Style(themeStyle(L"TextBlock", {{L"Foreground", L"TextFillColorSecondaryBrush"}}));
      label.VerticalAlignment(mux::VerticalAlignment::Bottom);
      label.Margin({0, 0, 0, 2});
      container.VerticalContentAlignment(mux::VerticalAlignment::Bottom);
      content.Children().Append(label);
      mux::Automation::AutomationProperties::SetHeadingLevel(container, peers::AutomationHeadingLevel::Level3);
    } else {
      container.ClearValue(controls::Control::VerticalContentAlignmentProperty());
      container.ClearValue(mux::Automation::AutomationProperties::HeadingLevelProperty());
      container.MinHeight(rowHeight(_controlSize));
      for (const auto width : {mux::GridLengthHelper::Auto(), mux::GridLengthHelper::Auto(), mux::GridLengthHelper::FromValueAndType(1, mux::GridUnitType::Star),
                               mux::GridLengthHelper::Auto()}) {
        controls::ColumnDefinition column;
        column.Width(width);
        content.ColumnDefinitions().Append(column);
      }
      controls::Button chevron;
      chevron.Width(kChevron);
      chevron.Height(kChevron);
      chevron.MinWidth(0);
      chevron.MinHeight(0);
      chevron.Padding({0, 0, 0, 0});
      chevron.IsTabStop(false);
      chevron.Resources(themeResources(subtleButton()));
      row.toggled = chevron.Click(winrt::auto_revoke, userHandler(*this, [id = item.id](HybridDesktopSourceList& self, auto&&) {
        if (const auto found = self._nodesById.find(id); found != self._nodesById.end()) self.setOpen(found->second, !self.isOpen(found->second));
      }));
      row.chevron = chevron;
      content.Children().Append(chevron);
      if (const auto icon = symbolIcon(item.symbolName, metrics.fontSize + 2)) {
        icon.Margin({0, 0, 10, 0});
        if (_tintColor) icon.Foreground(renderer::toBrush(*_tintColor));
        else icon.Style(themeStyle(L"FontIcon", {{L"Foreground", L"AccentTextFillColorPrimaryBrush"}}));
        controls::Grid::SetColumn(icon, 1);
        content.Children().Append(icon);
      }
      const auto label = textBlock(item.label, metrics.fontSize);
      controls::Grid::SetColumn(label, 2);
      content.Children().Append(label);
      if (item.badge && !item.badge->empty()) {
        const auto badge = textBlock(*item.badge, metrics.fontSize - 2);
        badge.Style(themeStyle(L"TextBlock", {{L"Foreground", L"TextFillColorSecondaryBrush"}}));
        badge.Margin({8, 0, 0, 0});
        controls::Grid::SetColumn(badge, 3);
        content.Children().Append(badge);
      }
    }
    // Its children, as the row sets the opacity of `content` itself.
    for (const auto& child : content.Children()) child.Opacity(_disabled || (!entry.isSection() && item.disabled.value_or(false)) ? kDisabledOpacity : 1);
    container.Content(content);
    controls::ToolTipService::SetToolTip(container, item.tooltip ? winrt::box_value(renderer::toHString(*item.tooltip)) : nullptr);
    mux::Automation::AutomationProperties::SetName(container, renderer::toHString(item.label));
    mux::Automation::AutomationProperties::SetItemStatus(container, renderer::toHString(item.badge.value_or("")));
  }
  if (entry.isSection()) return;
  container.Padding({(nested ? 0 : 8) + entry.depth * kIndent, 0, 12, 0});
  mux::Automation::AutomationProperties::SetLevel(container, entry.depth + 1);
  row.chevron.Visibility(group ? mux::Visibility::Visible : mux::Visibility::Collapsed);
  // Without its own chevron a row's icon still lines up with those of its siblings.
  container.Content().as<controls::Grid>().Margin({nested && !group ? kChevron : 0, 0, 0, 0});
  if (!group) return;
  controls::FontIcon arrow;
  arrow.IsTextScaleFactorEnabled(false);
  arrow.Glyph(open ? L"\uE70D" : L"\uE76C");
  arrow.FontSize(10);
  row.chevron.Content(arrow);
  mux::Automation::AutomationProperties::SetName(row.chevron, renderer::toHString((open ? "Collapse " : "Expand ") + item.label));
}

void HybridDesktopSourceList::showSelection() {
  auto& parts = partsOf<SourceListParts>(*this);
  const auto selected = std::find_if(_rows.begin(), _rows.end(), [&](size_t node) { return _selectedId == _nodes[node].item.id; });
  const int32_t index = selected == _rows.end() ? -1 : static_cast<int32_t>(selected - _rows.begin());
  if (parts.list.SelectedIndex() != index) apply([&] { parts.list.SelectedIndex(index); });
}

// ------------------------------------------------------------------------------------------ The user's changes

void HybridDesktopSourceList::select(size_t node) {
  const auto id = _nodes[node].item.id;
  if (id == _selectedId) return;
  propose([&] { if (const auto listener = _onSelect) listener->callSync(id); }, [&] { showSelection(); });
}

void HybridDesktopSourceList::selectRow(size_t node) {
  auto& parts = partsOf<SourceListParts>(*this);
  const auto container = parts.rows.at(_nodes[node].item.id).container;
  parts.list.ScrollIntoView(container);
  container.Focus(mux::FocusState::Keyboard);
  parts.list.SelectedItem(container);
}

void HybridDesktopSourceList::setOpen(size_t node, bool open) {
  if (_disabled || _nodes[node].children.empty() || isOpen(node) == open) return;
  const auto id = _nodes[node].item.id;
  _open[id] = open;
  showRows();
  if (const auto listener = _onToggleExpand) listener->callSync(id, open);
}

std::optional<size_t> HybridDesktopSourceList::focusedNode() const {
  const auto& parts = partsOf<SourceListParts>(const_cast<HybridDesktopSourceList&>(*this));
  if (!parts.root.XamlRoot()) return std::nullopt;
  const auto focused = mux::Input::FocusManager::GetFocusedElement(parts.root.XamlRoot());
  for (const auto node : _rows) {
    if (parts.rows.at(_nodes[node].item.id).container == focused) return node;
  }
  return std::nullopt;
}

bool HybridDesktopSourceList::keyDown(int key) {
  const auto node = focusedNode();
  if (!node || isDown(VK_CONTROL)) return false;
  const auto& entry = _nodes[*node];
  if (key == VK_UP || key == VK_DOWN) {
    // The keys Windows' own lists reorder with.
    if (!_reorderable || !isDown(VK_MENU) || !isDown(VK_SHIFT)) return false;
    const auto& siblings = entry.parent ? _nodes[*entry.parent].children : _roots;
    if (key == VK_UP && entry.index > 0) move(*node, entry.parent, entry.index - 1);
    if (key == VK_DOWN && entry.index + 1 < siblings.size()) move(*node, entry.parent, entry.index + 2);
    return true;
  }
  if (isDown(VK_MENU) || isDown(VK_SHIFT)) return false;
  const auto usable = [&](size_t other) { return !_nodes[other].isSection() && !_nodes[other].item.disabled.value_or(false); };
  if (key == VK_RIGHT) {
    if (entry.children.empty()) return true;
    if (!isOpen(*node)) setOpen(*node, true);
    else if (const auto child = std::find_if(entry.children.begin(), entry.children.end(), usable); child != entry.children.end()) selectRow(*child);
    return true;
  }
  if (key == VK_LEFT) {
    if (!entry.children.empty() && isOpen(*node)) setOpen(*node, false);
    else if (entry.parent && usable(*entry.parent)) selectRow(*entry.parent);
    return true;
  }
  return false;
}

bool HybridDesktopSourceList::typed(wchar_t character) {
  if (character < 0x20 || character == 0x7f || !focusedNode()) return false;
  const auto now = GetTickCount64();
  if (now - _typedAt > kTypingPause) {
    _typed.clear();
    _typedId.clear();
  }
  _typedAt = now;
  if (_typed.empty() && character == L' ') return false;
  _typed += character;
  // The same letter again goes to the next row with it.
  const bool repeated = _typed.find_first_not_of(_typed.front()) == std::wstring::npos;
  const auto text = repeated ? _typed.substr(0, 1) : _typed;
  const auto focused = focusedNode();
  const auto start = static_cast<size_t>(std::find(_rows.begin(), _rows.end(), *focused) - _rows.begin()) + (text.size() == 1 ? 1 : 0);
  for (size_t step = 0; step < _rows.size(); ++step) {
    const auto node = _rows[(start + step) % _rows.size()];
    const auto& item = _nodes[node].item;
    if (_nodes[node].isSection() || item.disabled.value_or(false)) continue;
    const auto label = renderer::toHString(item.label);
    if (FindNLSStringEx(LOCALE_NAME_USER_DEFAULT, FIND_STARTSWITH | LINGUISTIC_IGNORECASE | LINGUISTIC_IGNOREDIACRITIC, label.c_str(), static_cast<int>(label.size()),
                        text.c_str(), static_cast<int>(text.size()), nullptr, nullptr, nullptr, 0) < 0) continue;
    // The next letter of the same row's name changes nothing. The focus can still be elsewhere, until JS takes the row.
    if (repeated || item.id != _typedId) selectRow(node);
    _typedId = item.id;
    break;
  }
  return true;
}

std::optional<HybridDesktopSourceList::Drop> HybridDesktopSourceList::dropAt(double x, double y) const {
  const auto dragged = _draggedId ? _nodesById.find(*_draggedId) : _nodesById.end();
  if (dragged == _nodesById.end() || _rows.empty() || !_reorderable || _disabled) return std::nullopt;
  const auto& parts = partsOf<SourceListParts>(const_cast<HybridDesktopSourceList&>(*this));
  // The gap nearest to the pointer: above row `gap`.
  size_t gap = 0;
  double lineY = 0;
  for (size_t row = 0; row < _rows.size(); ++row) {
    const auto place = placeOf(parts.rows.at(_nodes[_rows[row]].item.id).container, parts.root);
    if (!place) continue;
    if (y < place->Y + place->Height / 2) {
      gap = row;
      if (row == 0) lineY = place->Y;
      break;
    }
    gap = row + 1;
    lineY = place->Y + place->Height;
  }
  const bool nested = std::any_of(_nodes.begin(), _nodes.end(), [](const Node& other) { return !other.isSection() && !other.children.empty(); });
  const auto left = [&](int depth) { return 4 + (nested ? kChevron : 8) + depth * kIndent; };
  Drop drop{std::nullopt, 0, left(0), lineY};
  if (gap > 0) {
    auto above = _rows[gap - 1];
    if (_nodes[above].isSection() || (isOpen(above) && !_nodes[above].children.empty())) {
      // Under an open group's own row: its first child.
      drop.parent = above;
      drop.x = left(_nodes[above].isSection() ? _nodes[above].depth : _nodes[above].depth + 1);
    } else {
      // Under the last row of a group, the pointer's place says which of the groups that end there it goes after.
      while (_nodes[above].parent && !_nodes[*_nodes[above].parent].isSection() && _nodes[above].index + 1 == _nodes[*_nodes[above].parent].children.size() &&
             x < left(_nodes[above].depth)) {
        above = *_nodes[above].parent;
      }
      drop.parent = _nodes[above].parent;
      drop.index = _nodes[above].index + 1;
      drop.x = left(_nodes[above].depth);
    }
  }
  // Not into itself or a row inside it.
  for (auto node = drop.parent; node; node = _nodes[*node].parent) {
    if (*node == dragged->second) return std::nullopt;
  }
  return drop;
}

void HybridDesktopSourceList::move(size_t node, std::optional<size_t> parent, size_t index) {
  const auto& entry = _nodes[node];
  if (_disabled || (entry.parent == parent && (index == entry.index || index == entry.index + 1))) return;
  const auto listener = _onReorder;
  if (!listener) return;
  listener->callSync(SourceListReorderEvent(entry.item.id, parent ? std::optional(_nodes[*parent].item.id) : std::nullopt, static_cast<double>(index)));
}

void HybridDesktopSourceList::openContextMenu(size_t node, double x, double y) {
  if (_nodes[node].isSection()) return;
  const auto& root = partsOf<SourceListParts>(*this).root;
  const auto hwnd = renderer::windowForRoot(root.XamlRoot());
  if (!hwnd) return;
  const auto offset = root.TransformToVisual(nullptr).TransformPoint({static_cast<float>(x), static_cast<float>(y)});
  const double scale = root.XamlRoot().RasterizationScale();
  POINT point{std::lround(offset.X * scale), std::lround(offset.Y * scale)};
  winrt::check_bool(ClientToScreen(hwnd, &point));
  const auto chosen = [owner = handlerOwner(), itemId = _nodes[node].item.id](const std::string& menuItemId) {
    const auto self = owner->lock();
    if (!self) return;
    if (const auto listener = static_cast<HybridDesktopSourceList&>(*self)._onContextMenuAction) listener->callSync(SourceListContextMenuEvent(itemId, menuItemId));
  };
  menu::popup(menu::make(_contextMenuItems, HybridDesktopMenu::OnClick::make(chosen)), hwnd, point);
}

// ------------------------------------------------------------------------------------------------------ Props

void HybridDesktopSourceList::setItems(const std::vector<SourceListItem>& items) {
  // A render passes a new array with the same items.
  if (items == _items) return;
  _items = items;
  rebuildTree();
  showRows();
}

void HybridDesktopSourceList::setSelectedId(const std::optional<std::string>& selectedId) {
  valueSet();
  _selectedId = selectedId;
  showSelection();
}

void HybridDesktopSourceList::setExpandedIds(const std::vector<std::string>& expandedIds) {
  if (expandedIds == _expandedIds) return;
  _expandedIds = expandedIds;
  _open.clear();
  rebuildTree();
  showRows();
}

void HybridDesktopSourceList::setReorderable(bool reorderable) {
  _reorderable = reorderable;
  auto& parts = partsOf<SourceListParts>(*this);
  parts.list.CanDragItems(reorderable);
  parts.root.AllowDrop(reorderable);
}

void HybridDesktopSourceList::applyEnabled() {
  partsOf<SourceListParts>(*this).list.IsEnabled(!_disabled);
  for (auto& [id, row] : partsOf<SourceListParts>(*this).rows) row.shown.reset();
  showRows();
}

void HybridDesktopSourceList::applyControlSize() {
  for (auto& [id, row] : partsOf<SourceListParts>(*this).rows) row.shown.reset();
  showRows();
}

void HybridDesktopSourceList::applyTint() {
  applyControlSize();
}

void HybridDesktopSourceList::applyAccessibilityLabel() {
  const auto& list = partsOf<SourceListParts>(*this).list;
  if (_accessibilityLabel) mux::Automation::AutomationProperties::SetName(list, renderer::toHString(*_accessibilityLabel));
  else list.ClearValue(mux::Automation::AutomationProperties::NameProperty());
}

} // namespace margelo::nitro::desktop
