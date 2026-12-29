# SourceList

A native sidebar list (`NSOutlineView` on macOS, `ListView` on Windows) with sections, icons, badges, nested items, drag to reorder, and context menus.

Use it for the sidebar of a window, like the ones in Mail, Notes, and Finder. It pairs with a split view, such as the one `createSplitNavigator` in `nitro-ui-navigation` creates. On iOS and Android, show the same destinations in a tab bar or a list.

## Example

```tsx
import { useMemo, useState } from 'react'
import { SourceList, type SourceListItem } from 'nitro-ui-desktop'

export function Sidebar({ unread, onNavigate }: { unread: number; onNavigate: (id: string) => void }) {
  const [selectedId, setSelectedId] = useState('inbox')

  const items = useMemo<SourceListItem[]>(
    () => [
      { id: 'library', label: 'Library', isSection: true },
      { id: 'inbox', parentId: 'library', label: 'Inbox', symbolName: 'tray', badge: unread > 0 ? String(unread) : undefined },
      { id: 'starred', parentId: 'library', label: 'Starred', symbolName: 'star' },
      { id: 'trash', parentId: 'library', label: 'Trash', symbolName: 'trash' },
      { id: 'places', label: 'Places', isSection: true },
      { id: 'north-pond', parentId: 'places', label: 'North Pond', symbolName: 'mappin' },
      { id: 'ridge-trail', parentId: 'places', label: 'Ridge Trail', symbolName: 'mappin' },
    ],
    [unread],
  )

  return (
    <SourceList
      items={items}
      selectedId={selectedId}
      onSelect={(id) => {
        setSelectedId(id)
        onNavigate(id)
      }}
      layout={{ flex: 1 }}
    />
  )
}
```

## Items and sections

`items` is a flat array. Each item names its parent with `parentId`, and items keep the order they have in the array. An item whose `parentId` doesn't match any item shows at the top level.

- **Sections** (`isSection: true`) are the small gray headers. They can't be selected, and they're always expanded.
- **Rows** show a `label`, an optional SF Symbol, and an optional `badge`, such as an unread count, at the trailing edge.
- **Nested rows**: give a row children by pointing their `parentId` at it. People expand and collapse it with the disclosure triangle.

`tintColor` colors the row icons; they use the system accent color by default. Type-to-select works: typing a row's first letters selects it.

## Selection

`selectedId` is controlled. Clicking a row or moving with the arrow keys calls `onSelect` with the row's `id`; if you don't update `selectedId`, the selection goes back. Disabled rows and sections can't be selected.

People can't clear the selection, so give `selectedId` a starting value. While `selectedId` is missing, or its row is inside a collapsed row, no row is highlighted. Without `selectedId`, clicked rows don't stay highlighted and the arrow keys can't move past the first row.

## Expanded rows

Rows with children start collapsed. List the ones to show expanded in `expandedIds`. `onToggleExpand` reports when people expand or collapse a row:

```tsx
const [expandedIds, setExpandedIds] = useState<string[]>(['projects'])

<SourceList
  items={items}
  selectedId={selectedId}
  onSelect={setSelectedId}
  expandedIds={expandedIds}
  onToggleExpand={(id, expanded) =>
    setExpandedIds((ids) => (expanded ? [...ids, id] : ids.filter((other) => other !== id)))
  }
  layout={{ flex: 1 }}
/>
```

`expandedIds` sets which groups are open when it changes, and for groups added later. Otherwise the list keeps the groups people opened or closed, including when `items` changes. Keeping `expandedIds` in sync with `onToggleExpand`, as above, lets you save and restore the open groups.

## Reorder by dragging

With `reorderable`, people can drag rows to a new position or a new parent. Sections can't be dragged. A row can't be dropped into its own children. The list doesn't move anything itself: `onReorder` reports the move, and you update `items`.

```tsx
import type { SourceListItem, SourceListReorderEvent } from 'nitro-ui-desktop'

function moveItem(items: SourceListItem[], event: SourceListReorderEvent): SourceListItem[] {
  const moved = items.find((item) => item.id === event.itemId)
  if (moved === undefined) return items

  // newIndex counts the dragged row if it was already under the same parent.
  const oldSiblings = items.filter((item) => item.parentId === event.newParentId)
  const oldIndex = oldSiblings.indexOf(moved)
  const index = oldIndex !== -1 && oldIndex < event.newIndex ? event.newIndex - 1 : event.newIndex

  const rest = items.filter((item) => item.id !== event.itemId)
  const siblings = rest.filter((item) => item.parentId === event.newParentId)
  const before = siblings[index]
  const insertAt = before === undefined ? rest.length : rest.indexOf(before)
  return [...rest.slice(0, insertAt), { ...moved, parentId: event.newParentId }, ...rest.slice(insertAt)]
}

<SourceList items={items} selectedId={selectedId} onSelect={setSelectedId} reorderable onReorder={(event) => setItems((current) => moveItem(current, event))} />
```

`newParentId` is the `id` of the row or section the row was dropped into, or `undefined` for the top level. `newIndex` is the drop position among that parent's children, counted before the dragged row is removed, which is why `moveItem` subtracts one when a row moves down under the same parent.

## Context menus

`contextMenuItems` adds a menu that opens when people right-click a row. It takes [`FlatMenuItem`](../desktop-apis/menus.md#types) objects, which name their parent with `parentId` instead of nesting. `onContextMenuAction` receives the clicked row's `id` and the chosen menu item's `id`:

```tsx
<SourceList
  items={items}
  selectedId={selectedId}
  onSelect={setSelectedId}
  contextMenuItems={[
    { id: 'rename', type: 'normal', label: 'Rename' },
    { id: 'sep', type: 'separator' },
    { id: 'delete', type: 'normal', label: 'Delete' },
  ]}
  onContextMenuAction={({ itemId, menuItemId }) => {
    if (menuItemId === 'rename') startRename(itemId)
    if (menuItemId === 'delete') deleteItem(itemId)
  }}
  layout={{ flex: 1 }}
/>
```

Sections don't show the menu.

## On Windows

- Left and Right close and open a row with children, and move between it and its rows.
- With `reorderable`, Alt+Shift+Up and Alt+Shift+Down move the row that has focus among its siblings. `onReorder` reports it like a drag.
- Shift+F10 and the menu key open the context menu of the row that has focus.

## Props

```ts
interface SourceListProps extends Omit<SharedViewProps, 'children'> {
  items: SourceListItem[]
  selectedId?: string
  expandedIds?: string[]
  reorderable?: boolean
  contextMenuItems?: FlatMenuItem[]
  disabled?: boolean
  size?: ControlSize
  tintColor?: ColorValue
  tooltip?: string
  accessibilityLabel?: string
  onSelect?: (id: string) => void
  onToggleExpand?: (id: string, expanded: boolean) => void
  onReorder?: (event: SourceListReorderEvent) => void
  onContextMenuAction?: (event: SourceListContextMenuEvent) => void
}
```

| Prop | Type | Default | Description |
| --- | --- | --- | --- |
| `items` | `SourceListItem[]` | Required | Every section and row, flat. |
| `selectedId` | `string` | None | `id` of the selected row. |
| `expandedIds` | `string[]` | `[]` | Rows shown expanded. Applied when it changes and to rows added later. |
| `reorderable` | `boolean` | `false` | Allow dragging rows to reorder them. |
| `contextMenuItems` | `FlatMenuItem[]` | `[]` | Menu shown when a row is right-clicked. |
| `disabled` | `boolean` | `false` | Ignore clicks and keyboard input. |
| `size` | `ControlSize` | `'regular'` | Control size. |
| `tintColor` | `ColorValue` | System accent | Icon color. |
| `tooltip` | `string` | None | Tooltip for the whole list. |
| `accessibilityLabel` | `string` | None | Screen reader label. |
| `onSelect` | `(id: string) => void` | None | Called with the proposed selection. |
| `onToggleExpand` | `(id: string, expanded: boolean) => void` | None | Called when a row is expanded or collapsed. |
| `onReorder` | `(event: SourceListReorderEvent) => void` | None | Called when a row is dropped in a new place. |
| `onContextMenuAction` | `(event: SourceListContextMenuEvent) => void` | None | Called when a context menu item is chosen. |

```ts
type SourceListItem = {
  id: string
  parentId?: string
  label: string
  symbolName?: string
  badge?: string
  isSection?: boolean
  disabled?: boolean
  tooltip?: string
}
```

| Field | Type | Description |
| --- | --- | --- |
| `id` | `string` | Unique ID. |
| `parentId` | `string` | `id` of the section or row this item belongs to. Leave it out for the top level. |
| `label` | `string` | Row or section text. |
| `symbolName` | `string` | SF Symbol shown before the label. |
| `badge` | `string` | Text at the trailing edge, such as a count. |
| `isSection` | `boolean` | Show as a section header. |
| `disabled` | `boolean` | Stop the row from being selected. |
| `tooltip` | `string` | Tooltip for the row. |

```ts
type SourceListReorderEvent = {
  itemId: string
  newParentId?: string
  newIndex: number
}

type SourceListContextMenuEvent = {
  itemId: string
  menuItemId: string
}
```

The list is 220 points wide and as tall as its rows unless the layout sizes it. In a sidebar, give it `layout={{ flex: 1 }}`. See [Common props](index.md#common-props).
