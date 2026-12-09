# Menus

Set the app's menu bar, update menu items as state changes, show context menus, and add items to the Dock menu.

`DesktopMenu` builds `NSMenu` objects from plain JavaScript arrays. Each item can run a callback, use a standard role such as Copy or Quit, show a keyboard shortcut, and be disabled or checked.

## Set the menu bar

```tsx
import { useEffect } from 'react'
import { DesktopMenu, isDesktopSupported, type MenuItem } from 'nitro-ui-desktop'

function buildMenu(actions: { newNote: () => void; save: () => void; toggleSidebar: () => void }): MenuItem[] {
  return [
    {
      label: 'Field Notes',
      submenu: [
        { role: 'about' },
        { type: 'separator' },
        { role: 'hide' },
        { role: 'hideOthers' },
        { role: 'unhide' },
        { type: 'separator' },
        { role: 'quit' },
      ],
    },
    {
      label: 'File',
      submenu: [
        { id: 'file-new', label: 'New Note', shortcut: 'CmdOrCtrl+N', onClick: actions.newNote },
        { id: 'file-save', label: 'Save', shortcut: 'CmdOrCtrl+S', onClick: actions.save },
        { type: 'separator' },
        { role: 'close' },
      ],
    },
    {
      label: 'View',
      submenu: [
        { id: 'view-sidebar', label: 'Show Sidebar', checked: true, shortcut: 'Alt+CmdOrCtrl+S', onClick: actions.toggleSidebar },
        { type: 'separator' },
        { role: 'toggleFullscreen' },
      ],
    },
    {
      label: 'Window',
      submenu: [{ role: 'minimize' }, { role: 'zoom' }, { type: 'separator' }, { role: 'front' }],
    },
  ]
}

export function useAppMenu(actions: { newNote: () => void; save: () => void; toggleSidebar: () => void }) {
  useEffect(() => {
    if (!isDesktopSupported()) return
    DesktopMenu.setApplicationMenu(buildMenu(actions))
  }, [actions])
}
```

The first top-level item is the app menu. macOS shows it in bold with the app's name, whatever its `label` is.

A top-level menu labeled `Window` (with that capitalization) becomes the app's Window menu, so macOS adds the list of open windows to it.

`setApplicationMenu` replaces the whole menu bar each time you call it. To change a few items, use [`updateMenuItem`](#update-items).

### The Edit menu

When your menu bar has no top-level item labeled `Edit` (in any letter case) and no item with an editing role (`'undo'`, `'redo'`, `'cut'`, `'copy'`, `'paste'`, `'delete'`, or `'selectAll'`), `setApplicationMenu` adds a standard Edit menu after the app menu, with Undo, Redo, Cut, Copy, Paste, Delete, and Select All. Text fields need those items for their keyboard shortcuts to work.

To build your own Edit menu, add one with that label. To have no Edit menu, pass `{ mergeDefaultEditMenu: false }`:

```ts
DesktopMenu.setApplicationMenu(items, { mergeDefaultEditMenu: false })
```

### Restore the default menu bar

`resetApplicationMenu()` puts back the menu bar the app had before your first `setApplicationMenu` call.

## Items

An item's `type` comes from its fields when you don't set it: an item with a `submenu` is a submenu, and any other item is a normal item. Set `type: 'separator'` for a separator line.

```ts
const items: MenuItem[] = [
  { label: 'Export', submenu: [{ label: 'PDF', onClick: exportPdf }, { label: 'Markdown', onClick: exportMarkdown }] },
  { type: 'separator' },
  { label: 'Archive', enabled: false },
  { label: 'Pinned', checked: true, onClick: togglePinned },
]
```

- `enabled: false` disables an item. Items you don't disable are enabled. A menu that holds a disabled item with no role stops enabling items from the focused view, so items with a role in that same menu stay enabled.
- `checked: true` shows a checkmark. It doesn't toggle on click; update it yourself.
- `id` is how you refer to an item later. Items without an `id` get a generated one, so set `id` on every item you plan to update.

### Roles

A role gives an item standard macOS behavior, title, and shortcut. Set `label` or `shortcut` to override the default.

| Role | Action | Default title | Default shortcut |
| --- | --- | --- | --- |
| `'about'` | Show the standard About panel | About *App* | |
| `'hide'` | Hide the app | Hide *App* | Cmd+H |
| `'hideOthers'` | Hide other apps | Hide Others | Option+Cmd+H |
| `'unhide'` | Show all apps | Show All | |
| `'quit'` | Quit the app | Quit *App* | Cmd+Q |
| `'undo'` | Undo | Undo | Cmd+Z |
| `'redo'` | Redo | Redo | Shift+Cmd+Z |
| `'cut'` | Cut | Cut | Cmd+X |
| `'copy'` | Copy | Copy | Cmd+C |
| `'paste'` | Paste | Paste | Cmd+V |
| `'delete'` | Delete | Delete | |
| `'selectAll'` | Select all | Select All | Cmd+A |
| `'close'` | Close the front window | Close | Cmd+W |
| `'minimize'` | Minimize the front window | Minimize | Cmd+M |
| `'zoom'` | Zoom the front window | Zoom | |
| `'toggleFullscreen'` | Toggle full screen | Enter Full Screen | Ctrl+Cmd+F |
| `'front'` | Bring all windows to front | Bring All to Front | |
| `'none'` | No role (same as leaving `role` out) | | |

*App* is the window title set in `main.swift`. Editing roles such as `'copy'` act on whatever has keyboard focus, and macOS enables or disables them to match. An item with a role doesn't call `onClick`.

### Shortcuts

`shortcut` is a string of modifiers and one key joined with `+`, such as `'CmdOrCtrl+Shift+S'`.

| Modifier | Names |
| --- | --- |
| Command | `Cmd`, `Command`, `Meta`, `Super`, `CmdOrCtrl`, `CommandOrControl` |
| Control | `Ctrl`, `Control` |
| Option | `Alt`, `Option`, `Opt` |
| Shift | `Shift` |

Names are not case-sensitive. Menu shortcuts take the same keys as [global shortcuts](shortcuts.md#accelerators), such as `S`, `1`, `,`, `Return`, `Escape`, `Backspace`, `Up`, `Home`, `PageDown`, or `F5`, plus `+` (written `'Cmd++'` or `'Cmd+Plus'`). `CmdOrCtrl` means Command on macOS, so the same string can work on other desktop platforms.

An empty `shortcut` means no shortcut. On an item with a role, it also removes the role's default shortcut:

```ts
{ role: 'quit', shortcut: '' } // Quit without Cmd+Q
```

An unknown key makes `setApplicationMenu`, `showContextMenu`, `setDockMenu`, and `DesktopTray.setMenu` throw, for example `Unknown key 'foo' in accelerator 'Cmd+Foo'.`

Menu shortcuts work while your app is active. For shortcuts that work while another app is in front, use [Global shortcuts](shortcuts.md).

## Update items

`updateMenuItem` changes an item in the menu bar in place. It returns `false` when no item with that `id` exists.

```ts
DesktopMenu.updateMenuItem('file-save', { enabled: hasUnsavedChanges })
DesktopMenu.updateMenuItem('view-sidebar', { checked: sidebarVisible, label: sidebarVisible ? 'Hide Sidebar' : 'Show Sidebar' })
```

It only finds items set with `setApplicationMenu`, not items in context menus, the Dock menu, or menu bar icons. `enabled` has no effect on items with a role, which AppKit enables from the focused view. Setting `enabled` on an item stops its menu from enabling items from the focused view, as `enabled: false` does in `setApplicationMenu`, so items with a role in that menu stay enabled.

## Context menus

`showContextMenu` opens a menu at a point and returns when it closes. JavaScript doesn't run while the menu is open. Pass a `view` to measure `x` and `y` in points from that view's top-left corner, or leave it out to use screen points from the top-left of the primary display.

Pair it with `onSecondaryClick` from [interactions](interactions.md) to show a menu when someone right-clicks a view:

```tsx
import { useMemo, useRef } from 'react'
import { DesktopMenu, useDesktopInteraction, type DesktopInteractionOptions } from 'nitro-ui-desktop'
import { Text, View, type ViewRef } from 'nitro-ui-renderer'

export function NoteRow({ title, onRename, onDelete }: { title: string; onRename: () => void; onDelete: () => void }) {
  const ref = useRef<ViewRef | null>(null)

  const interaction = useMemo<DesktopInteractionOptions>(
    () => ({
      onSecondaryClick: (event) => {
        if (ref.current === null) return
        DesktopMenu.showContextMenu(
          [
            { label: 'Rename', onClick: onRename },
            { type: 'separator' },
            { label: 'Delete', onClick: onDelete },
          ],
          { x: event.x, y: event.y, view: ref.current },
        )
      },
    }),
    [onRename, onDelete],
  )
  useDesktopInteraction(ref, interaction)

  return (
    <View ref={ref} layout={{ padding: 8 }}>
      <Text>{title}</Text>
    </View>
  )
}
```

## Dock menu

`setDockMenu` sets the items that appear above the standard items when someone right-clicks the app's Dock icon. These calls are macOS-only, so guard them with `isMacOS()`.

```ts
import { DesktopMenu, isMacOS } from 'nitro-ui-desktop'

if (isMacOS()) {
  DesktopMenu.setDockMenu([
    { label: 'New Note', onClick: newNote },
    { label: 'New Window', onClick: openWindow },
  ])
}

// Later:
DesktopMenu.clearDockMenu()
```

## On iOS and Android

Every `DesktopMenu` call throws when `isDesktopSupported()` is `false`. `setDockMenu` and `clearDockMenu` throw when `isMacOS()` is `false`.

## Types

```ts
const DesktopMenu: {
  setApplicationMenu(items: readonly MenuItem[], options?: SetApplicationMenuOptions): void
  resetApplicationMenu(): void
  updateMenuItem(id: string, patch: { label?: string; enabled?: boolean; checked?: boolean }): boolean
  showContextMenu(items: readonly MenuItem[], location: { x: number; y: number; view?: ViewSpec }): void
  setDockMenu(items: readonly MenuItem[]): void
  clearDockMenu(): void
}
```

```ts
interface MenuItem {
  id?: string
  type?: MenuItemType
  label?: string
  role?: MenuItemRole
  shortcut?: string
  enabled?: boolean
  checked?: boolean
  submenu?: MenuItem[]
  onClick?: () => void
}
```

| Field | Type | Default | Description |
| --- | --- | --- | --- |
| `id` | `string` | Generated | Identifies the item for `updateMenuItem`. |
| `type` | `MenuItemType` | `'submenu'` with `submenu`, else `'normal'` | `'separator'` draws a separator line. |
| `label` | `string` | The role's title, or empty | The item's title. |
| `role` | `MenuItemRole` | `'none'` | Standard behavior. See [Roles](#roles). |
| `shortcut` | `string` | The role's shortcut, or none | Keyboard shortcut. See [Shortcuts](#shortcuts). |
| `enabled` | `boolean` | `true` | Set `false` to disable the item. |
| `checked` | `boolean` | `false` | Shows a checkmark. |
| `submenu` | `MenuItem[]` | None | Child items. |
| `onClick` | `() => void` | None | Runs when the item is chosen. Not called for items with a role. |

```ts
interface SetApplicationMenuOptions {
  mergeDefaultEditMenu?: boolean
}
```

| Field | Type | Default | Description |
| --- | --- | --- | --- |
| `mergeDefaultEditMenu` | `boolean` | `true` | Add the standard Edit menu when the menu bar has none. |

```ts
type MenuItemType = 'normal' | 'separator' | 'submenu'

type MenuItemRole =
  | 'none'
  | 'about'
  | 'hide'
  | 'hideOthers'
  | 'unhide'
  | 'quit'
  | 'undo'
  | 'redo'
  | 'cut'
  | 'copy'
  | 'paste'
  | 'delete'
  | 'selectAll'
  | 'close'
  | 'minimize'
  | 'zoom'
  | 'toggleFullscreen'
  | 'front'
```

`FlatMenuItem` is the flat form of `MenuItem` that [`SourceList`](../controls/source-list.md#context-menus) takes for its context menu. Items refer to their parent by `parentId` instead of nesting:

```ts
type FlatMenuItem = {
  id: string
  parentId?: string
  type: MenuItemType
  label?: string
  role?: MenuItemRole
  shortcut?: string
  enabled?: boolean
  checked?: boolean
}
```
