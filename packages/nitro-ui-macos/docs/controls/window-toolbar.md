# WindowToolbar

Give the window a native toolbar (`NSToolbar` on macOS) with a title, subtitle, buttons, toggles, segmented controls, menus, a search field, and a sidebar toggle.

The toolbar is the strip at the top of a window that holds the window's main commands. `WindowToolbar` declares it from React: you describe the items, and the component keeps the native toolbar in sync.

## Example

```tsx
import { useMemo, useState } from 'react'
import { WindowToolbar, type ToolbarItemConfig } from 'nitro-ui-desktop'
import { View } from 'nitro-ui-renderer'

export function NotesWindow({ notes }: { notes: { id: string; title: string }[] }) {
  const [query, setQuery] = useState('')
  const [layoutIndex, setLayoutIndex] = useState(0)

  const items = useMemo<ToolbarItemConfig[]>(
    () => [
      { id: 'sidebar', kind: 'sidebarToggle' },
      { id: 'sidebar-separator', kind: 'sidebarTrackingSeparator' },
      { id: 'new', kind: 'button', label: 'New Note', symbolName: 'square.and.pencil' },
      { id: 'flex', kind: 'flexibleSpace' },
      {
        id: 'layout',
        kind: 'segmented',
        label: 'View',
        segments: [
          { id: 'list', symbolName: 'list.bullet', tooltip: 'List' },
          { id: 'grid', symbolName: 'square.grid.2x2', tooltip: 'Grid' },
        ],
        selectedSegmentIndex: layoutIndex,
      },
      { id: 'search', kind: 'search', placeholder: 'Search notes', searchValue: query },
    ],
    [layoutIndex, query],
  )

  return (
    <View layout={{ flex: 1 }}>
      <WindowToolbar
        title="Notes"
        subtitle={`${notes.length} notes`}
        items={items}
        onItemPress={(id) => {
          if (id === 'new') createNote()
        }}
        onSegmentSelect={(_id, index) => setLayoutIndex(index)}
        onSearchChange={(_id, text) => setQuery(text)}
      />
      {/* Window content */}
    </View>
  )
}
```

Mount `WindowToolbar` anywhere in the window's React tree. It takes up no space in the layout, attaches to the window it's rendered in, and removes the toolbar when it unmounts. Render one per window. While it's mounted, a navigator from `nitro-ui-navigation` in the same window shows no toolbar of its own (no Back button, sidebar toggle, or title); its toolbar comes back when `WindowToolbar` unmounts.

`title` sets the window's title, and `subtitle` shows a second line under it. Leave `title` out to keep the window's own title. While it's mounted, the toolbar sets the window's title, subtitle, toolbar style, and title bar separator, and restores them when it unmounts. It leaves the window's [`titleBarStyle`](../desktop-apis/windows.md#title-bar-and-background) alone.

## Item kinds

| `kind` | What it shows | Callback |
| --- | --- | --- |
| `'button'` | A button with an SF Symbol, a label, or both. | `onItemPress(id)` |
| `'toggle'` | A button that stays pressed in while `active` is `true`. | `onItemPress(id)` |
| `'segmented'` | A segmented control from `segments`. | `onSegmentSelect(id, index, segmentId)` |
| `'search'` | A search field that expands from a button when space is tight. | `onSearchChange(id, text)`, `onSearchSubmit(id, text)` |
| `'menu'` | A button that opens a menu of `menuItems`. | `onMenuSelect(id, menuItemId)` |
| `'sidebarToggle'` | The standard button that shows and hides the sidebar of a split view. | `onSidebarToggle()` |
| `'sidebarTrackingSeparator'` | A divider that lines up with the sidebar's edge, so items before it sit over the sidebar. | |
| `'flexibleSpace'` | Space that grows to push later items to the trailing edge. | |
| `'space'` | A fixed gap. | |

Every item needs a unique `id`. `label` is the name shown under the item when `displayMode` includes labels, and in the overflow menu when the toolbar is too narrow; it defaults to the `id`, except on a `'search'` item (`Search`) and a `'sidebarToggle'` item (`Sidebar`). `tooltip` and `disabled` work on buttons, toggles, segmented items, menus, search fields, and the sidebar toggle.

The toolbar keeps its items as long as the list of `id`s and `kind`s stays the same, and updates their labels, icons, and states in place. Changing an item's `id` or `kind`, or adding or removing an item, rebuilds the toolbar.

## Controlled items

Toggles, segmented items, and search fields are controlled, like the other [native controls](index.md#controlled-values). Their callbacks report what the person did; you update the item's `active`, `selectedSegmentIndex`, or `searchValue`. If you don't, the item goes back.

```tsx
const [showInfo, setShowInfo] = useState(false)

const items = useMemo<ToolbarItemConfig[]>(
  () => [{ id: 'info', kind: 'toggle', label: 'Info', symbolName: 'info.circle', active: showInfo }],
  [showInfo],
)

<WindowToolbar items={items} onItemPress={(id) => id === 'info' && setShowInfo((on) => !on)} />
```

## Search

A `'search'` item is an `NSSearchToolbarItem`. Without `searchValue`, the field keeps whatever the person types, and `onSearchChange` reports it. Pass `searchValue` to control it: the field then shows only the values your `onSearchChange` accepts.

```tsx
{ id: 'search', kind: 'search', placeholder: 'Search notes', searchValue: query }

<WindowToolbar
  items={items}
  onSearchChange={(_id, text) => setQuery(text)}
  onSearchSubmit={(_id, text) => runSearch(text)}
/>
```

`onSearchSubmit` runs when the person presses Return. A controlled field keeps what the person types while they edit, so the caret and input-method composition aren't disturbed; text you never accept is reverted when editing ends. See [Controlled values](index.md#controlled-values).

## Menus

A `'menu'` item opens a menu of [`SelectOption`](pop-up-button.md#props) items. The one matching `selectedMenuItemId` shows a checkmark.

```ts
{
  id: 'sort',
  kind: 'menu',
  label: 'Sort',
  symbolName: 'arrow.up.arrow.down',
  menuItems: [
    { id: 'modified', label: 'Date Modified' },
    { id: 'title', label: 'Title' },
  ],
  selectedMenuItemId: sort,
}
```

## Sidebar items

`'sidebarToggle'` sends AppKit's standard toggle-sidebar action, which a split view from `createSplitNavigator` in `nitro-ui-navigation` responds to, then calls `onSidebarToggle`, whether or not a split view took the action. Its label defaults to `Sidebar`, its tooltip to `Toggle Sidebar`, and its icon to `sidebar.leading`.

`'sidebarTrackingSeparator'` lines up with the first split view it finds in the window. It's only added when the window has one. Put the sidebar toggle before it so the toggle sits over the sidebar, as in Finder and Mail.

## Placement and style

- `navigational: true` puts a button, toggle, segmented, or menu item in the leading area next to the title, where back and forward buttons go.
- `bordered: false` removes the bezel from a button. Buttons are bordered by default.
- `prominent: true` tints a `'button'` or `'menu'` item's background with the accent color, like a Done button. It needs macOS 26 or newer and is ignored on earlier versions.
- `toolbarStyle` sets how the toolbar and title share the title bar:

| `toolbarStyle` | Layout |
| --- | --- |
| `'unified'` | Title and toolbar items share one tall bar. The default. |
| `'unifiedCompact'` | The same, with a shorter bar. |
| `'expanded'` | Title above the toolbar items. |
| `'preference'` | Centered items, for settings windows with sections. |

- `displayMode` chooses `'iconOnly'` (default), `'iconAndLabel'`, or `'labelOnly'`.
- `showsBaselineSeparator` (default `true`) draws the line under the toolbar.

## On Windows

The toolbar is a bar under the title bar and the [application menu](../desktop-apis/menus.md#set-the-menu-bar), or at the top of a window with [`titleBarStyle: 'hiddenInset'`](../desktop-apis/windows.md#title-bar-and-background). Dragging an empty part of it moves the window. What is different:

- The title bar shows `title – subtitle` on one line.
- Buttons have no border by default. `bordered: true` gives them one.
- `prominent` works on every supported version.
- `navigational` items and the sidebar toggle come first in the bar.
- `sidebarTrackingSeparator` shows nothing.
- Labels sit beside the icons. An item without an icon always shows its label.
- `toolbarStyle` sets the height, 40 for `'unifiedCompact'` and 48 for the others, and `'preference'` centers the items.
- There is no overflow menu. When space is tight, search fields shrink; put `flexibleSpace` between groups and keep the bar short enough for the window's least width.
- A split navigator in the window keeps its own header.

## On iOS and Android

Render `WindowToolbar` only where `isDesktopSupported()` is `true`. On mobile, put the same commands in your navigation header.

## Props

```ts
interface WindowToolbarProps {
  title?: string
  subtitle?: string
  toolbarStyle?: ToolbarStyle
  displayMode?: ToolbarDisplayMode
  showsBaselineSeparator?: boolean
  items: ToolbarItemConfig[]
  onItemPress?: (itemId: string) => void
  onSegmentSelect?: (itemId: string, index: number, segmentId: string) => void
  onSearchChange?: (itemId: string, text: string) => void
  onSearchSubmit?: (itemId: string, text: string) => void
  onMenuSelect?: (itemId: string, menuItemId: string) => void
  onSidebarToggle?: () => void
}
```

| Prop | Type | Default | Description |
| --- | --- | --- | --- |
| `title` | `string` | The window's title | Window title. |
| `subtitle` | `string` | None | Second line under the title. |
| `toolbarStyle` | `ToolbarStyle` | `'unified'` | See [Placement and style](#placement-and-style). |
| `displayMode` | `ToolbarDisplayMode` | `'iconOnly'` | Icons, labels, or both. |
| `showsBaselineSeparator` | `boolean` | `true` | Draw the line under the toolbar. |
| `items` | `ToolbarItemConfig[]` | Required | The items, from leading to trailing. |
| `onItemPress` | `(itemId) => void` | None | A button or toggle was clicked. |
| `onSegmentSelect` | `(itemId, index, segmentId) => void` | None | A segment was chosen. |
| `onSearchChange` | `(itemId, text) => void` | None | The search text changed. |
| `onSearchSubmit` | `(itemId, text) => void` | None | Return was pressed in the search field. |
| `onMenuSelect` | `(itemId, menuItemId) => void` | None | A menu item was chosen. |
| `onSidebarToggle` | `() => void` | None | The sidebar toggle was clicked. |

`WindowToolbar` doesn't take `layout`, `style`, or the other view props.

```ts
type ToolbarItemConfig = {
  id: string
  kind: ToolbarItemKind
  label?: string
  tooltip?: string
  symbolName?: string
  disabled?: boolean
  active?: boolean
  prominent?: boolean
  segments?: SegmentedSegment[]
  selectedSegmentIndex?: number
  placeholder?: string
  searchValue?: string
  menuItems?: SelectOption[]
  selectedMenuItemId?: string
  navigational?: boolean
  bordered?: boolean
}
```

| Field | Used by | Description |
| --- | --- | --- |
| `id` | All | Unique ID, passed to the callbacks. |
| `kind` | All | See [Item kinds](#item-kinds). |
| `label` | All with a button | Item name. Defaults to `id`, or `Search` and `Sidebar` for those kinds. |
| `tooltip` | Buttons, toggles, segmented, menus, search, sidebar toggle | Tooltip text. |
| `symbolName` | Buttons, toggles, menus, sidebar toggle | SF Symbol for the item. |
| `disabled` | Buttons, toggles, segmented, menus, search, sidebar toggle | Disable the item. |
| `active` | `'toggle'` | Whether the toggle is pressed in. |
| `prominent` | `'button'`, `'menu'` | Tints the item's background, like a Done button. Needs macOS 26 or newer on macOS. |
| `segments` | `'segmented'` | The segments. See [`SegmentedSegment`](segmented-control.md#props). |
| `selectedSegmentIndex` | `'segmented'` | Selected segment. `-1` or left out selects none. |
| `placeholder` | `'search'` | Placeholder text. Defaults to `Search`. |
| `searchValue` | `'search'` | Text in the field. |
| `menuItems` | `'menu'` | The menu's items. |
| `selectedMenuItemId` | `'menu'` | Item shown with a checkmark. |
| `navigational` | Buttons, toggles, segmented | Place the item in the leading, navigational area. |
| `bordered` | `'button'` | Draw a bezel. Defaults to `true` on macOS and `false` on Windows. |

```ts
type ToolbarItemKind =
  | 'button'
  | 'toggle'
  | 'segmented'
  | 'search'
  | 'menu'
  | 'sidebarToggle'
  | 'sidebarTrackingSeparator'
  | 'flexibleSpace'
  | 'space'

type ToolbarStyle = 'unified' | 'unifiedCompact' | 'expanded' | 'preference'

type ToolbarDisplayMode = 'iconOnly' | 'iconAndLabel' | 'labelOnly'
```
