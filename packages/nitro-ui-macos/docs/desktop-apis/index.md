# Desktop APIs

`nitro-ui-desktop` adds native windows, menus, tray icons and system integrations to NitroUI apps.

macOS and Windows support [app and system calls](app.md), the [shell](shell.md), the [system clipboard](clipboard.md), [global shortcuts](shortcuts.md), [multiple windows](windows.md), [menus](menus.md), [tray icons](tray.md), [dialogs](dialogs.md), [local notifications](notifications.md) and [view interactions](interactions.md). The Dock badge and bounce methods use the taskbar on Windows.

Use `isDesktopSupported()` for shared calls and native controls, and `isMacOS()` for activation policy, named pasteboards, Dock menus, tray titles, SF Symbols and the `'copy'` cursor. See [platform coverage by method](https://github.com/imranbarbhuiya/nitro-ui-desktop/blob/main/packages/nitro-ui-desktop/PARITY.md).

On macOS, these APIs call AppKit synchronously on the main thread. Calls that wait for the user or the system return a `Promise`.

## Install

First add a [macOS target](../getting-started.md) or [Windows target](https://github.com/imranbarbhuiya/nitro-ui-desktop/blob/main/packages/nitro-ui-windows/README.md#add-windows-to-an-existing-app). Replace `<version>` with the installed version of `nitro-ui-macos` or `nitro-ui-windows`. Run `prepare` on each platform you build for.

```sh
bun add nitro-ui-desktop@<version>
bun run macos:prepare            # macOS
bunx nitro-ui-windows prepare    # Windows
```

`nitro-ui-macos` and `nitro-ui-windows` are optional peers. Each target's `prepare` stops with an error on a mismatched pair.

`nitro-ui-desktop` ships a `nitro-macos.json` instead of a `nitro.json`, so `nitro-ui prepare` ignores it on iOS and Android. Your mobile builds don't change.

## A first example

On macOS and Windows this screen sets the app menu when it mounts and opens a second window from a menu item.

```tsx
import { useEffect } from 'react'
import { createDesktopWindow, DesktopMenu, isDesktopSupported } from 'nitro-ui-desktop'
import { Text, View } from 'nitro-ui-renderer'

function AboutWindow() {
  return (
    <View layout={{ flex: 1, padding: 20, gap: 12, justifyContent: 'center' }}>
      <Text fontSize={18} fontWeight="bold">Field Notes</Text>
      <Text>Notes for your next walk.</Text>
    </View>
  )
}

function openAbout() {
  createDesktopWindow({ title: 'About', width: 320, height: 180, resizable: false }, () => <AboutWindow />)
}

export function App() {
  useEffect(() => {
    if (!isDesktopSupported()) return
    DesktopMenu.setApplicationMenu([
      {
        label: 'Field Notes',
        submenu: [
          { label: 'About Field Notes', onClick: openAbout },
          { type: 'separator' },
          { role: 'quit' },
        ],
      },
    ])
    return () => DesktopMenu.resetApplicationMenu()
  }, [])

  return (
    <View layout={{ flex: 1, padding: 24 }}>
      <Text fontSize={22} fontWeight="bold">Field Notes</Text>
    </View>
  )
}
```

To try these APIs on Windows, open the [Windows example's Desktop tab](https://github.com/imranbarbhuiya/nitro-ui-desktop/blob/main/apps/windows-example/src/DesktopScreen.tsx). Choose **Windows & input** to open a companion window or drag a note. Choose **System** to try the file picker, clipboard, tray, shortcuts and notifications.

## Guard desktop calls

> [!WARNING]
> Importing `nitro-ui-desktop` is safe in code shared with iOS and Android. Native calls there throw or return a rejected promise.

Check the platform before each call, and before rendering [native controls](../controls/index.md), which work on macOS and Windows.

```ts
import { DesktopApp, isDesktopSupported, isMacOS } from 'nitro-ui-desktop'

if (isDesktopSupported()) {
  console.log(DesktopApp.getLocale())
}

if (isMacOS()) {
  console.log(DesktopApp.getActivationPolicy())
}
```

Each page lists which calls need `isMacOS()`. See [Guard `nitro-ui-desktop`](../macos-only-code.md#guard-nitro-ui-desktop) for the guard functions and their exact errors.

## APIs

| Page | Exports | Use it to |
| --- | --- | --- |
| [App windows](windows.md) | `createDesktopWindow`, `DesktopWindow`, `DesktopWindowManager`, `addWindowDragRegion` | Open more windows, each with its own React tree. |
| [Menus](menus.md) | `DesktopMenu` | Set the menu bar, show context menus and customize the macOS Dock menu. |
| [Tray and menu bar icons](tray.md) | `DesktopTray` | Put an icon with its own menu in the Windows notification area or the macOS menu bar. |
| [Dialogs](dialogs.md) | `DesktopDialog` | Choose files or folders, pick a save location and show message boxes. |
| [Clipboard](clipboard.md) | `DesktopClipboard`, `getDesktopClipboard` | Read and write text, HTML, images, and files. |
| [Notifications](notifications.md) | `DesktopNotifications` | Check permission, show local notifications and handle clicks. |
| [Shell](shell.md) | `DesktopShell` | Open URLs and files, select items in Finder or File Explorer, and move files to the Trash or Recycle Bin. |
| [App and system](app.md) | `DesktopApp` | Dock or taskbar badge, activation policy, launch at login, single instance, opened files, system paths, displays and power events. |
| [Global shortcuts](shortcuts.md) | `DesktopShortcuts` | React to a key combination while another app is in front. |
| [Interactions and drag and drop](interactions.md) | `useDesktopInteraction`, `attachDesktopInteraction`, `DesktopViewAttachment` | Add hover, cursors, tooltips, right-click, keyboard focus, and drag and drop to any `View`. |
| [Native controls](../controls/index.md) | `Button`, `Slider`, `SourceList`, `WindowToolbar`, and more | Use AppKit controls on macOS and WinUI 3 controls on Windows as React components. |

## Subscriptions

Calls that start with `on`, such as `win.onResize` or `DesktopApp.onOpenFiles`, return a `DesktopSubscription`. Call `remove()` to stop listening, usually in an effect's cleanup:

```ts
type DesktopSubscription = {
  remove: () => void
}
```

```tsx
useEffect(() => {
  if (!isDesktopSupported()) return
  const sub = DesktopApp.onOpenFiles((paths) => openDocuments(paths))
  return () => sub.remove()
}, [])
```

## Errors in callbacks

Native code calls your listeners and handlers synchronously. When one throws, the error is reported like any other uncaught error in your app, and the native side carries on with its default behavior. For example, a close handler that throws lets the window close.

## Reloading JavaScript

A JavaScript reload (`Cmd+R` on macOS or `Ctrl+R` on Windows in Debug) unregisters global shortcuts, clears listeners and releases the single-instance lock. It closes windows from `createDesktopWindow`, removes tray icons and resets the application menu and last-window close policy. On macOS it also resets the Dock menu. Run your setup in an effect in your root component to restore it after each reload.

## The app delegate

On macOS, `DesktopApp.onOpenFiles`, `DesktopApp.onOpenUrl`, `DesktopApp.setShouldQuitHandler`, `DesktopWindowManager.setLastWindowClosePolicy` and `DesktopMenu.setDockMenu` need an app delegate that adopts `NitroDesktopHostDelegate`. The `NitroUIAppDelegate` subclass that `init` creates in `main.swift` does this. With another delegate they throw:

```text
<feature> needs an app delegate that adopts NitroDesktopHostDelegate, such as NitroUIAppDelegate.
```

The teardown on [reload](#reloading-javascript) needs it too.

## Types

Every type used on these pages is exported from `nitro-ui-desktop`. Import types with `import type`:

```ts
import type { DesktopWindowOptions, MenuItem, OpenDialogResult } from 'nitro-ui-desktop'
```
