# Menu bar icon

Put an icon or a short title in the macOS menu bar, with its own menu and click handler.

`DesktopTray` creates an `NSStatusItem`. It's how menu bar utilities, sync clients, and timers show their state when no window is open.

## Add an icon with a menu

```tsx
import { useEffect } from 'react'
import { DesktopApp, DesktopTray, isMacOS } from 'nitro-ui-desktop'

let tray: DesktopTray | undefined

export function useSyncTray(syncNow: () => void, lastSynced: string) {
  useEffect(() => {
    if (!isMacOS()) return
    tray = new DesktopTray({
      symbolName: 'arrow.triangle.2.circlepath',
      tooltip: 'Field Notes sync',
    })
    return () => {
      tray?.remove()
      tray = undefined
    }
  }, [])

  useEffect(() => {
    tray?.setMenu([
      { label: `Last synced ${lastSynced}`, enabled: false },
      { type: 'separator' },
      { label: 'Sync Now', onClick: syncNow },
      { label: 'Open Field Notes', onClick: () => DesktopApp.activate() },
      { type: 'separator' },
      { role: 'quit' },
    ])
  }, [lastSynced, syncNow])
}
```

A tray stays in the menu bar until you call `remove()` or the JavaScript runtime reloads, even if you drop every reference to the `DesktopTray`. Keep a reference so you can update or remove it later.

The menu takes the same [`MenuItem`](menus.md#items) arrays as the menu bar, including roles and shortcuts.

## Icons and titles

Pass one icon source in the options, or set it later:

```ts
const tray = new DesktopTray({ title: '25:00' }) // Text only

tray.setIconFromSymbol('timer') // SF Symbol, macOS only
tray.setIconFromFile('/Users/me/Library/Application Support/FieldNotes/tray.png')
tray.setIconFromImage(image) // An Image from nitro-ui-renderer/hybrids
tray.title = '24:59' // Text next to the icon
tray.tooltip = 'Focus timer'
```

- `iconPath` and `setIconFromFile` load an image file from an absolute path. File and `Image` icons are scaled to the menu bar's 18-point icon height, keeping their aspect ratio.
- `symbolName` and `setIconFromSymbol` use an SF Symbol. Check the symbol exists on the oldest macOS version you support. `setIconFromSymbol` is macOS-only.
- `isTemplate` (default `true`) draws the icon as a template image: macOS ignores its colors and tints it to match the menu bar, in light and dark mode. Pass `false` for a full-color icon.

When the options have both `iconPath` and `symbolName`, `iconPath` wins. The icon methods, and the constructor for the icon in its options, throw when they can't load the image:

```text
Failed to load tray icon image from '<path>'.
No system symbol named '<name>' found for tray icon.
Failed to copy image for tray icon.
```

## Clicks

`setOnClick` runs a listener when someone clicks the icon. It receives `'left'` or `'right'`; a Control-click counts as `'right'`.

```ts
tray.setOnClick((button) => {
  if (button === 'left') toggleTimer()
})
```

When the icon also has a menu, any click opens the menu and calls the listener as it opens. Call `setMenu` inside the listener to change the items that are about to show:

```ts
tray.setOnClick(() => {
  tray.setMenu(buildMenuForCurrentState())
})
```

Passing an empty array to `setMenu` there closes the menu instead. `clearMenu()` removes the menu, after which clicks only call the listener. `setOnClick(undefined)` removes the listener.

## Hide the Dock icon

Menu bar utilities often have no Dock icon or app menu. Change the activation policy with [`DesktopApp`](app.md#dock-and-activation-policy):

```ts
if (isMacOS()) {
  DesktopApp.setActivationPolicy('accessory')
}
```

## On iOS and Android

The constructor throws when `isDesktopSupported()` is `false`, and `setIconFromSymbol` throws when `isMacOS()` is `false`.

## Types

```ts
class DesktopTray {
  constructor(options?: TrayOptions)

  readonly isRemoved: boolean
  title: string
  tooltip: string

  setIconFromFile(path: string, isTemplate?: boolean): void
  setIconFromImage(image: Image, isTemplate?: boolean): void
  setIconFromSymbol(symbolName: string, isTemplate?: boolean): void
  setMenu(items: readonly MenuItem[]): void
  clearMenu(): void
  setOnClick(listener?: (button: TrayClickButton) => void): void
  remove(): void
}
```

| Member | Description |
| --- | --- |
| `isRemoved` | `true` after `remove()`. A removed tray ignores further calls. |
| `title` | Text shown in the menu bar, next to the icon if there is one. |
| `tooltip` | Text shown when the pointer rests on the icon. |
| `setIconFrom*(…, isTemplate)` | Replace the icon. `isTemplate` defaults to `true`. |
| `setMenu(items)` | Attach or replace the menu. |
| `clearMenu()` | Remove the menu. |
| `setOnClick(listener)` | Set or clear the click listener. |
| `remove()` | Remove the icon from the menu bar. |

```ts
type TrayOptions = {
  title?: string
  tooltip?: string
  iconPath?: string
  symbolName?: string
  isTemplate?: boolean
}
```

| Option | Type | Default | Description |
| --- | --- | --- | --- |
| `title` | `string` | `''` | Text shown in the menu bar. |
| `tooltip` | `string` | None | Tooltip text. |
| `iconPath` | `string` | None | Absolute path to an image file. |
| `symbolName` | `string` | None | SF Symbol name. Used when `iconPath` isn't set. |
| `isTemplate` | `boolean` | `true` | Tint the icon to match the menu bar. |

```ts
type TrayClickButton = 'left' | 'right'
```

`Image` is the image type from `nitro-ui-renderer/hybrids`.
