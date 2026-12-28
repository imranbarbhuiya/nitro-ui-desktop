# Tray and menu bar icons

Put an icon with its own menu and click handler in the Windows notification area or the macOS menu bar.

If your app should stay open after the last window closes, set the [last-window close policy](windows.md#when-the-last-window-closes) to `'keepRunning'`. Include commands to reopen the app and quit in the tray menu.

## Add an icon with a menu

```tsx
import { useEffect } from 'react'
import { DesktopApp, DesktopTray, isDesktopSupported, isMacOS } from 'nitro-ui-desktop'

let tray: DesktopTray | undefined

export function useSyncTray(syncNow: () => void, lastSynced: string) {
  useEffect(() => {
    if (!isDesktopSupported()) return
    tray = new DesktopTray({
      symbolName: isMacOS() ? 'arrow.triangle.2.circlepath' : undefined,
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

The icon stays until you call `remove()` or the JavaScript runtime reloads, even if you drop every reference to the `DesktopTray`. Keep a reference so you can update or remove it later.

The menu takes the same [`MenuItem`](menus.md#items) arrays as the menu bar. On Windows a tray menu displays shortcut hints. Register the shortcuts in the application menu to handle them while the app is active.

## Icons and titles

Pass an icon source in the options or set it later. Windows uses the [app icon](https://github.com/imranbarbhuiya/nitro-ui-desktop/tree/main/packages/nitro-ui-windows#app-icon) by default. The Windows shell must be running to add an icon.

```ts
const tray = new DesktopTray({ tooltip: 'Focus timer' })
tray.setIconFromImage(image) // An Image from nitro-ui-renderer/hybrids
if (isMacOS()) {
  tray.setIconFromSymbol('timer')
  tray.title = '24:59'
}
```

- On Windows, `iconPath` and `setIconFromFile` accept absolute paths and paths relative to the executable. Files must stay inside the app's folder or the renderer's temporary image folder, even after resolving links and junctions. Use a local image such as a PNG or ICO. Network paths and `file:` URLs throw.
- Windows keeps the icon's colors and ignores `isTemplate`. Use `tooltip` for text, with at most 127 UTF-16 code units and no NUL characters. Reading `title` returns `''`. A nonempty title or an SF Symbol throws.
- On macOS, use an absolute file path, an `Image` or an SF Symbol. File and `Image` icons scale to 18 points high. The default `isTemplate: true` tints the icon to match the menu bar. Pass `false` for a full-color icon.

When the options have both `iconPath` and `symbolName`, `iconPath` wins. The constructor and icon methods throw when they can't load the image. macOS errors include

```text
Failed to load tray icon image from '<path>'.
No system symbol named '<name>' found for tray icon.
Failed to copy image for tray icon.
```

## Clicks

`setOnClick` receives `'left'` or `'right'`. Keyboard activation on Windows counts as `'left'`. A Control-click on macOS counts as `'right'`.

```ts
tray.setOnClick((button) => {
  if (button === 'left') toggleTimer()
})
```

When the icon also has a menu, either click calls the listener as the menu opens. Call `setMenu` inside the listener to change the items that are about to show.

```ts
tray.setOnClick(() => {
  tray.setMenu(buildMenuForCurrentState())
})
```

Passing an empty array to `setMenu` there closes the menu instead. `clearMenu()` removes the menu, after which clicks only call the listener. `setOnClick(undefined)` removes the listener.

## Hide the Dock icon

On macOS, a menu bar utility can hide its Dock icon and app menu by changing the activation policy with [`DesktopApp`](app.md#dock-and-activation-policy).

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
| `title` | Text shown in the macOS menu bar, next to the icon if there is one. |
| `tooltip` | Text shown when the pointer rests on the icon. |
| `setIconFrom*(…, isTemplate)` | Replace the icon. `isTemplate` defaults to `true`. |
| `setMenu(items)` | Attach or replace the menu. |
| `clearMenu()` | Remove the menu. |
| `setOnClick(listener)` | Set or clear the click listener. |
| `remove()` | Remove the tray or menu bar icon. |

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
| `title` | `string` | `''` | Text shown in the macOS menu bar. |
| `tooltip` | `string` | None | Tooltip text. |
| `iconPath` | `string` | None | Path to an image file. See [Icons and titles](#icons-and-titles). |
| `symbolName` | `string` | None | SF Symbol name on macOS. Used when `iconPath` isn't set. |
| `isTemplate` | `boolean` | `true` | Tint the icon to match the macOS menu bar. |

```ts
type TrayClickButton = 'left' | 'right'
```

`Image` is the image type from `nitro-ui-renderer/hybrids`.
