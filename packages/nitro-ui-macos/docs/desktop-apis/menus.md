# Menus

Set the app's menu bar, update menu items as state changes, show context menus and customize the macOS Dock menu.

`DesktopMenu` builds native menus from JavaScript arrays. Windows shows a WinUI menu bar in each window, including windows you open later. macOS shows one menu bar for the app.

## Set the menu bar

```tsx
import { useEffect } from 'react'
import { DesktopMenu, isDesktopSupported, type MenuItem } from 'nitro-ui-desktop'

function buildMenu(actions: { newNote: () => void; save: () => void; toggleSidebar: () => void }): MenuItem[] {
  return [
    {
      label: 'Field Notes',
      submenu: [{ role: 'quit' }],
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
    return () => DesktopMenu.resetApplicationMenu()
  }, [actions])
}
```

On Windows, a top-level item with a submenu opens it. A top-level command runs directly when clicked.

On macOS the first top-level item is the app menu. macOS shows it in bold with the app's name, whatever its `label` is. macOS adds the list of open windows to a top-level menu labeled `Window` (with that capitalization).

`setApplicationMenu` replaces the whole menu bar each time you call it. To change a few items, use [`updateMenuItem`](#update-items).

### The Edit menu

By default, `setApplicationMenu` inserts Edit after the first item. It includes Undo, Redo, Cut, Copy, Paste, Delete and Select All. A top-level item labeled `Edit` (in any letter case) or any item with one of those editing roles suppresses the default menu.

Pass `{ mergeDefaultEditMenu: false }` to omit the default menu. On macOS, text fields need the editing roles for keyboard shortcuts to work.

```ts
DesktopMenu.setApplicationMenu(items, { mergeDefaultEditMenu: false })
```

### Restore the default menu bar

`resetApplicationMenu()` removes the bar from every Windows window or restores the original macOS menu bar.

## Items

If you omit `type`, an item with a `submenu` is a submenu, and any other item is a normal item. Set `type: 'separator'` for a separator line.

```ts
const items: MenuItem[] = [
  { label: 'Export', submenu: [{ label: 'PDF', onClick: exportPdf }, { label: 'Markdown', onClick: exportMarkdown }] },
  { type: 'separator' },
  { label: 'Archive', enabled: false },
  { label: 'Pinned', checked: true, onClick: togglePinned },
]
```

- `enabled: false` disables an item. On Windows, disabling a submenu also disables shortcuts for its children.
- `checked: true` shows a checkmark. Update it yourself when the state changes.
- Set `id` on each item you plan to update. Other items get generated IDs. Windows requires IDs to be unique across the whole menu, including submenus.

### Roles

A role runs a standard action instead of `onClick`. Set `label` or `shortcut` to override the defaults. The Windows menu call throws if it includes `'about'`, `'hideOthers'` or `'unhide'`.

| Role | macOS title and shortcut | Windows title and shortcut |
| --- | --- | --- |
| `'about'` | About *App* | Unsupported |
| `'hide'` | Hide *App* (Cmd+H) | Hide |
| `'hideOthers'` | Hide Others (Option+Cmd+H) | Unsupported |
| `'unhide'` | Show All | Unsupported |
| `'quit'` | Quit *App* (Cmd+Q) | Exit (Ctrl+Q) |
| `'undo'` | Undo (Cmd+Z) | Undo (Ctrl+Z) |
| `'redo'` | Redo (Shift+Cmd+Z) | Redo (Ctrl+Y) |
| `'cut'` | Cut (Cmd+X) | Cut (Ctrl+X) |
| `'copy'` | Copy (Cmd+C) | Copy (Ctrl+C) |
| `'paste'` | Paste (Cmd+V) | Paste (Ctrl+V) |
| `'delete'` | Delete | Delete |
| `'selectAll'` | Select All (Cmd+A) | Select All (Ctrl+A) |
| `'close'` | Close (Cmd+W) | Close (Ctrl+W) |
| `'minimize'` | Minimize (Cmd+M) | Minimize |
| `'zoom'` | Zoom | Maximize or Restore |
| `'toggleFullscreen'` | Enter Full Screen (Ctrl+Cmd+F) | Toggle Full Screen (F11) |
| `'front'` | Bring All to Front | Bring All to Front |
| `'none'` | No role | No role |

On Windows, editing roles act on the focused text field in the menu's window. `'hide'` hides the main window. `'front'` raises visible windows without restoring minimized ones.

On macOS, *App* is the window title set in `main.swift`. AppKit enables editing roles according to keyboard focus. Disabling an item with no role turns off this automatic behavior for its menu.

### Shortcuts

`shortcut` is a string of modifiers and one key joined with `+`, such as `'CmdOrCtrl+Shift+S'`.

Menu shortcuts use the [global shortcut names](shortcuts.md#accelerators) and also accept `+` (written `'CmdOrCtrl++'` or `'CmdOrCtrl+Plus'`). `CmdOrCtrl` maps to Command on macOS and Ctrl on Windows. `Cmd` alone maps to the Windows key on Windows.

An empty `shortcut` removes the role's default shortcut.

```ts
{ role: 'quit', shortcut: '' } // Quit without a shortcut
```

An unknown key makes `setApplicationMenu`, `showContextMenu`, `setDockMenu`, and `DesktopTray.setMenu` throw, for example `Unknown key 'foo' in accelerator 'Cmd+Foo'.`

Menu shortcuts work while your app is active. On Windows only the application menu handles shortcuts. Opening a modal sheet disables the menu bar and its shortcuts in that window. Context and tray menus display shortcuts as hints. For shortcuts that work while another app is in front, use [Global shortcuts](shortcuts.md).

## Update items

`updateMenuItem` changes an item in the menu bar in place. It returns `false` when no item with that `id` exists.

```ts
DesktopMenu.updateMenuItem('file-save', { enabled: hasUnsavedChanges })
DesktopMenu.updateMenuItem('view-sidebar', { checked: sidebarVisible, label: sidebarVisible ? 'Hide Sidebar' : 'Show Sidebar' })
```

Updates apply only to the application menu. Windows applies each change in all windows and returns `false` for separators. On macOS, AppKit controls whether role items are enabled. Setting `enabled` on a custom item turns off automatic enabling for that menu.

## Context menus

Pass a `view` to measure `x` and `y` in logical points from that view's top-left corner. Omit it to use screen points from the top-left of the primary display.

On Windows, `showContextMenu` needs an open window. It returns immediately and queues a native menu for the next turn of the UI thread. On macOS it returns when the menu closes. Put the action in `onClick` on both platforms.

On both platforms, use [`onSecondaryClick`](interactions.md#right-and-middle-clicks) to show a menu when someone right-clicks a view. On macOS, Control-click opens the menu too.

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

// Later, when removing the menu
if (isMacOS()) DesktopMenu.clearDockMenu()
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
