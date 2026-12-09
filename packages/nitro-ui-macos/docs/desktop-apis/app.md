# App and system

Control the app as a whole, including its Dock icon, quitting, login items, and single-instance behavior, and read system information such as paths, displays, and power events.

`DesktopApp` is a set of functions around `NSApplication`, `NSWorkspace`, and related system services. Most calls work on any desktop platform `nitro-ui-desktop` supports; the Dock and activation policy calls are macOS-only and need `isMacOS()`.

## Dock and activation policy

```ts
import { DesktopApp, isMacOS } from 'nitro-ui-desktop'

export function showUnreadCount(count: number) {
  if (!isMacOS()) return
  DesktopApp.setDockBadge(count > 0 ? String(count) : '')
}
```

`setDockBadge('')` removes the badge. `getDockBadge()` returns the current text, or `''`.

`bounceDock` asks for attention by bouncing the Dock icon while the app is in the background:

```ts
const requestId = DesktopApp.bounceDock('critical')
// Later, if the person dealt with it another way:
DesktopApp.cancelBounceDock(requestId)
```

`'informational'` (default) bounces once. `'critical'` bounces until the app becomes active. When the app is already active, nothing bounces.

The activation policy decides whether the app has a Dock icon and a menu bar:

| Policy | Dock icon | Menu bar | Use for |
| --- | --- | --- | --- |
| `'regular'` | Yes | Yes | Normal apps. The default. |
| `'accessory'` | No | No, but its windows can still come to the front | Menu bar utilities with a [menu bar icon](tray.md). |
| `'prohibited'` | No | No, and it can't create windows or be activated | Background helpers. |

```ts
if (isMacOS()) {
  const changed = DesktopApp.setActivationPolicy('accessory')
  console.log(DesktopApp.getActivationPolicy(), changed)
}
```

`setActivationPolicy` returns `false` when macOS refuses the change.

If your app also uses [notifications](notifications.md), macOS may hide the Dock badge until the person allows notifications.

## Show, hide, and quit

```ts
DesktopApp.activate() // Bring the app to the front, even if another app is active
DesktopApp.hide() // Hide all of the app's windows, like Cmd+H
DesktopApp.show() // Unhide them
DesktopApp.quit() // Quit, asking the quit handler first
```

### Confirm before quitting

`setShouldQuitHandler` runs before the app quits, whether from Cmd+Q, the Quit menu item, `quit()`, or logging out. Return `false` to keep the app running:

```ts
DesktopApp.setShouldQuitHandler(() => {
  if (!hasUnsavedChanges()) return true
  void confirmQuit()
  return false
})

async function confirmQuit() {
  const { buttonIndex } = await DesktopDialog.showMessageBox({
    title: 'Quit with unsaved changes?',
    buttons: ['Quit', 'Cancel'],
  })
  if (buttonIndex === 0) {
    DesktopApp.setShouldQuitHandler(undefined)
    DesktopApp.quit()
  }
}
```

The handler must answer synchronously, so show any dialog after returning `false`, then call `quit()` again. Pass `undefined` to remove the handler.

## Launch at login

```ts
const status = DesktopApp.getLaunchAtLoginStatus()
if (status !== 'unsupported') {
  DesktopApp.setLaunchAtLogin(true)
}
```

This registers the app itself as a login item with `SMAppService`. `setLaunchAtLogin(true)` returns `true` when the app is registered or waiting for approval, and `setLaunchAtLogin(false)` returns `true` once it's removed. Both throw the system's error when registration fails, which can happen for apps that aren't signed.

| Status | Meaning |
| --- | --- |
| `'enabled'` | The app opens at login. |
| `'disabled'` | The app isn't registered. |
| `'requiresApproval'` | Registered, but the person has to allow it in System Settings > General > Login Items. |
| `'notFound'` | macOS can't find the app to register. |
| `'unsupported'` | The status isn't one the API recognizes. |

## Single instance

Opening an app from Finder or the Dock normally activates the copy that's already running. Running the executable directly, `open -n`, or a second copy of the app can still start another process. Request a lock at startup to keep one instance:

```tsx
import { useEffect } from 'react'
import { DesktopApp, isDesktopSupported } from 'nitro-ui-desktop'

export function useSingleInstance(openArgs: (args: string[]) => void) {
  useEffect(() => {
    if (!isDesktopSupported()) return
    const isPrimary = DesktopApp.requestSingleInstanceLock('com.example.fieldnotes')
    if (!isPrimary) {
      DesktopApp.quit()
      return
    }
    const sub = DesktopApp.onSecondInstance((args) => {
      DesktopApp.activate()
      openArgs(args)
    })
    return () => sub.remove()
  }, [openArgs])
}
```

- The first process to call `requestSingleInstanceLock` gets the lock and `true`. Calling it again in the same process also returns `true`, whatever name you pass; only the first name is locked.
- A later process gets `false`, and the first process's `onSecondInstance` listeners receive the later process's command-line arguments. The first argument is the path of its executable.
- Characters other than letters, digits, `.`, `_`, and `-` in the lock name are replaced with `_`. An empty name throws `Single-instance lockName must be non-empty.`, and a lock file that can't be opened throws `Failed to open single-instance lock file at '<path>' (errno=<n>).`
- `releaseSingleInstanceLock()` gives up the lock. Quitting releases it too.

The lock is a file in your user's temporary directory, and the later process sends its arguments to the first through a distributed notification. Any process in the same login session can post that notification, so treat the `onSecondInstance` arguments as untrusted input. In sandboxed apps macOS drops the arguments, and the listener receives an empty array.

## Files and URLs opened with the app

When someone opens a document with your app, drops files on its Dock icon, or opens a link with one of your URL schemes, macOS sends it to the app. Listen for them:

```ts
const files = DesktopApp.onOpenFiles((paths) => {
  for (const path of paths) openDocument(path)
})

const urls = DesktopApp.onOpenUrl((url) => {
  // url is the full string, such as 'fieldnotes://note/42'
  routeTo(url)
})
```

File URLs go to `onOpenFiles` as paths; every other URL goes to `onOpenUrl`, one call per URL. Files and URLs that arrive before the first listener is registered, such as the ones the app was launched with, are queued in order and delivered to the first listener when it registers. Up to 64 of each are kept; older ones are dropped. The queue is cleared when the runtime reloads.

To receive links, declare the URL scheme in `macos/Info.plist`. See [`Info.plist` and entitlements](../building-and-distributing.md#infoplist-and-entitlements). To open documents, including files dropped on the Dock icon, and to appear in Finder's Open With menu, declare document types (`CFBundleDocumentTypes`) there too: the Dock only takes files of types the app declares.

### Recent documents

```ts
DesktopApp.addRecentDocument('/Users/me/Documents/Walk notes.md')
DesktopApp.clearRecentDocuments()
```

Recent documents appear in the Dock icon's menu, and in an Open Recent menu when your menu bar has one.

## System paths

```ts
const support = DesktopApp.getPath('appData') // ~/Library/Application Support
const notesFolder = `${support}/com.example.fieldnotes`
```

| Name | Path |
| --- | --- |
| `'home'` | The home folder. |
| `'desktop'` | `~/Desktop` |
| `'documents'` | `~/Documents` |
| `'downloads'` | `~/Downloads` |
| `'temp'` | The per-user temporary folder. |
| `'appData'` | `~/Library/Application Support`. Create a folder named after your bundle ID inside it for your app's files. |
| `'cache'` | `~/Library/Caches` |
| `'logs'` | `~/Library/Logs` |

Paths are absolute and have no trailing slash. Inside the App Sandbox, the folders under `~/Library` point into the app's container.

## Locale and accessibility

```ts
DesktopApp.getLocale() // 'en_US'
DesktopApp.getPreferredLanguages() // ['en-US', 'de-DE']
DesktopApp.isReducedMotionEnabled() // true when Reduce motion is on
```

`isReducedMotionEnabled()` reads the current setting each time you call it. Check it before starting large animations.

## Accent color

`getAccentColor()` returns the accent color chosen in System Settings > Appearance as a packed `0xRRGGBBAA` number, the same format NitroUI views take for colors:

```tsx
const accent = DesktopApp.getAccentColor()
const label = <Text color={accent}>Selected</Text>
const hex = `#${accent.toString(16).padStart(8, '0')}` // '#007affff'
```

## Displays

`getScreens()` lists the connected displays. Frames use points from the top-left of the primary display, like [window positions](windows.md#size-and-position). `visibleFrame` leaves out the menu bar and the Dock.

```ts
const main = DesktopApp.getScreens().find((screen) => screen.isPrimary)
if (main !== undefined) {
  const { x, y, width } = main.visibleFrame
  win.setPosition(x + width - 400, y + 20) // Top-right corner of the usable area
}

const sub = DesktopApp.onScreensChanged((screens) => {
  console.log(`${screens.length} displays`)
})
```

`onScreensChanged` runs when a display is connected or disconnected, or when its resolution or arrangement changes.

## Power events

```ts
const sub = DesktopApp.onPowerEvent((event) => {
  if (event === 'willSleep') pauseSync()
  if (event === 'didWake') resumeSync()
})
```

| Event | When |
| --- | --- |
| `'willSleep'` | The Mac is about to sleep. |
| `'didWake'` | The Mac woke from sleep. |
| `'screensDidSleep'` | The displays turned off. |
| `'screensDidWake'` | The displays turned on. |
| `'sessionDidResignActive'` | Another user took over the screen with fast user switching. |
| `'sessionDidBecomeActive'` | This user's session is active again. |

## On iOS and Android

Every `DesktopApp` call throws when `isDesktopSupported()` is `false`. The Dock and activation policy calls (`setDockBadge`, `getDockBadge`, `bounceDock`, `cancelBounceDock`, `getActivationPolicy`, `setActivationPolicy`) throw when `isMacOS()` is `false`.

## Types

```ts
const DesktopApp: {
  // macOS only
  setDockBadge(label: string): void
  getDockBadge(): string
  bounceDock(type?: BounceType): number
  cancelBounceDock(requestId: number): void
  getActivationPolicy(): ActivationPolicy
  setActivationPolicy(policy: ActivationPolicy): boolean

  hide(): void
  show(): void
  activate(): void
  quit(): void
  setShouldQuitHandler(handler?: () => boolean): void

  getLaunchAtLoginStatus(): LaunchAtLoginStatus
  setLaunchAtLogin(enabled: boolean): boolean

  requestSingleInstanceLock(lockName: string): boolean
  releaseSingleInstanceLock(): void
  onSecondInstance(listener: (args: string[]) => void): DesktopSubscription

  onOpenFiles(listener: (paths: string[]) => void): DesktopSubscription
  onOpenUrl(listener: (url: string) => void): DesktopSubscription
  addRecentDocument(path: string): void
  clearRecentDocuments(): void

  getPath(name: SystemPathName): string
  getLocale(): string
  getPreferredLanguages(): string[]
  isReducedMotionEnabled(): boolean
  getAccentColor(): number
  getScreens(): DisplayInfo[]
  onScreensChanged(listener: (screens: DisplayInfo[]) => void): DesktopSubscription
  onPowerEvent(listener: (event: PowerEventType) => void): DesktopSubscription
}
```

```ts
type DisplayInfo = {
  id: string
  name: string
  frame: WindowFrame
  visibleFrame: WindowFrame
  scaleFactor: number
  isPrimary: boolean
}
```

| Field | Type | Description |
| --- | --- | --- |
| `id` | `string` | The display's ID, stable while it stays connected. |
| `name` | `string` | The display's name, such as `Built-in Retina Display`. |
| `frame` | `WindowFrame` | The whole display. |
| `visibleFrame` | `WindowFrame` | The area not covered by the menu bar and the Dock. |
| `scaleFactor` | `number` | Pixels per point, such as `2` on Retina displays. |
| `isPrimary` | `boolean` | `true` for the display with the menu bar. |

```ts
type ActivationPolicy = 'regular' | 'accessory' | 'prohibited'

type BounceType = 'informational' | 'critical'

type LaunchAtLoginStatus = 'enabled' | 'disabled' | 'requiresApproval' | 'notFound' | 'unsupported'

type SystemPathName = 'home' | 'desktop' | 'documents' | 'downloads' | 'temp' | 'appData' | 'cache' | 'logs'

type PowerEventType =
  | 'willSleep'
  | 'didWake'
  | 'screensDidSleep'
  | 'screensDidWake'
  | 'sessionDidResignActive'
  | 'sessionDidBecomeActive'
```

`WindowFrame` is described in [Windows](windows.md#types).
