# Desktop APIs

`nitro-ui-desktop` gives a NitroUI app what a desktop app needs beyond its views: windows, menus, a menu bar icon, dialogs, the clipboard, notifications, and more.

macOS and Windows support [app and system calls](app.md), the [shell](shell.md), the [system clipboard](clipboard.md), [global shortcuts](shortcuts.md) and [multiple windows](windows.md). The Dock badge and bounce methods use the taskbar on Windows. Activation policy and named pasteboards require macOS.

Use `isMacOS()` for all other APIs on this page, including menus, tray icons, dialogs, notifications, view interactions and AppKit controls. Calling those APIs on Windows throws.

On macOS, these APIs call AppKit synchronously on the main thread. Calls that wait for the user or the system return a `Promise`.

## Install

Install `nitro-ui-desktop` at the same version as each desktop target. Run `prepare` for the targets you build.

```sh
bun add nitro-ui-desktop@<renderer-version>
bun run macos:prepare            # macOS
bunx nitro-ui-windows prepare    # Windows
```

`nitro-ui-macos` and `nitro-ui-windows` are optional peers. Each target's `prepare` stops with an error on a mismatched pair.

`nitro-ui-desktop` ships a `nitro-macos.json` instead of a `nitro.json`, so `nitro-ui prepare` ignores it on iOS and Android. Your mobile builds don't change.

## A first example

On macOS this screen sets the app menu when it mounts and opens a second window from a menu item.

```tsx
import { useEffect } from 'react'
import {
  Button,
  createDesktopWindow,
  DesktopMenu,
  isMacOS,
  type DesktopWindow,
} from 'nitro-ui-desktop'
import { Text, View } from 'nitro-ui-renderer'

function AboutWindow({ win }: { win: DesktopWindow }) {
  return (
    <View layout={{ flex: 1, padding: 20, gap: 12, justifyContent: 'center' }}>
      <Text fontSize={18} fontWeight="bold">Field Notes</Text>
      <Text>Notes for your next walk.</Text>
      <Button title="Close" onPress={() => win.close()} />
    </View>
  )
}

function openAbout() {
  createDesktopWindow({ title: 'About', width: 320, height: 180, resizable: false }, (win) => (
    <AboutWindow win={win} />
  ))
}

export function App() {
  useEffect(() => {
    if (!isMacOS()) return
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
  }, [])

  return (
    <View layout={{ flex: 1, padding: 24 }}>
      <Text fontSize={22} fontWeight="bold">Field Notes</Text>
    </View>
  )
}
```

## Guard calls on iOS and Android

> [!WARNING]
> Importing `nitro-ui-desktop` is safe in code shared with iOS and Android. Native calls there throw or return a rejected promise.

Check the platform before each call, and render [native controls](../controls/index.md) only on macOS.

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
| [Windows](windows.md) | `createDesktopWindow`, `DesktopWindow`, `DesktopWindowManager`, `addWindowDragRegion` | Open more windows, each with its own React tree. |
| [Menus](menus.md) | `DesktopMenu` | Set the menu bar, show context menus, and set the Dock menu. |
| [Menu bar icon](tray.md) | `DesktopTray` | Put an icon or title in the menu bar with its own menu. |
| [Dialogs](dialogs.md) | `DesktopDialog` | Show open, save, and alert panels, as sheets or on their own. |
| [Clipboard](clipboard.md) | `DesktopClipboard`, `getDesktopClipboard` | Read and write text, HTML, images, and files. |
| [Notifications](notifications.md) | `DesktopNotifications` | Ask for permission, show local notifications, and handle clicks. |
| [Shell](shell.md) | `DesktopShell` | Open URLs and files, select items in Finder or File Explorer, and move files to the Trash or Recycle Bin. |
| [App and system](app.md) | `DesktopApp` | Dock or taskbar badge, activation policy, launch at login, single instance, opened files, system paths, displays and power events. |
| [Global shortcuts](shortcuts.md) | `DesktopShortcuts` | React to a key combination while another app is in front. |
| [Interactions and drag and drop](interactions.md) | `useDesktopInteraction`, `attachDesktopInteraction`, `DesktopViewAttachment` | Add hover, cursors, tooltips, right-click, keyboard focus, and drag and drop to any `View`. |
| [Native controls](../controls/index.md) | `Button`, `Slider`, `SourceList`, `WindowToolbar`, and more | Use AppKit controls as React components. |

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

A JavaScript reload (`Cmd+R` on macOS or `Ctrl+R` on Windows in Debug) unregisters global shortcuts, clears listeners and releases the single-instance lock. On both platforms it closes windows from `createDesktopWindow` and resets the last-window close policy to its default. On macOS it also removes menu bar icons and resets the app and Dock menus. Run your setup in an effect in your root component to restore it after each reload.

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
