# App and system

Control the app as a whole, including its Dock icon, quitting, login items, and single-instance behavior, and read system information such as paths, displays, and power events.

`DesktopApp` works on macOS and Windows. Use `isDesktopSupported()` in shared code and `isMacOS()` for the two activation policy calls.

## Dock and activation policy

```ts
import { DesktopApp, isDesktopSupported, isMacOS } from 'nitro-ui-desktop'

export function showUnreadCount(count: number) {
  if (!isDesktopSupported()) return
  DesktopApp.setDockBadge(count > 0 ? String(count) : '')
}
```

`setDockBadge('')` removes the badge. `getDockBadge()` returns the current text, or `''`. On Windows the taskbar overlay shows up to two characters or an ellipsis for longer labels. The accessible description retains the full label.

`bounceDock` asks for attention by bouncing the Dock icon or flashing the Windows taskbar button.

```ts
const requestId = DesktopApp.bounceDock('critical')
// Later, if the person dealt with it another way:
DesktopApp.cancelBounceDock(requestId)
```

`'informational'` (default) requests one bounce or flash. `'critical'` asks for attention until the app becomes active.

On macOS the activation policy decides whether the app has a Dock icon and a menu bar.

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
DesktopApp.activate() // Ask the system to bring the app to the front
DesktopApp.hide() // Hide the main window on Windows or all app windows on macOS
DesktopApp.show() // Show the app
DesktopApp.quit() // Quit, asking the quit handler first
```

### Confirm before quitting

`setShouldQuitHandler` runs before `quit()`, a normal quit on macOS, closing the [last visible window](windows.md#when-the-last-window-closes) on Windows under the `quit` policy or a request to end the session. Return `false` to keep the app running. Use a [message box](dialogs.md#ask-a-question) to confirm before discarding changes.

```ts
let confirming = false
DesktopApp.setShouldQuitHandler(() => {
  if (confirming) return false
  if (!hasUnsavedChanges()) return true
  confirming = true
  void confirmQuit().catch(console.error).finally(() => { confirming = false })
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
if (status !== 'unsupported' && status !== 'notFound') {
  DesktopApp.setLaunchAtLogin(true)
}
```

On macOS the app registers as a login item with `SMAppService`. On Windows an unpackaged app uses its own entry in the current user's `Run` registry key. An MSIX uses the `NitroDesktopStartup` startup task in its manifest. `setLaunchAtLogin(true)` can return `true` while approval is pending. Check the status again after the user responds.

| Status | Meaning |
| --- | --- |
| `'enabled'` | The app is registered to open at login. |
| `'disabled'` | The app isn't registered. |
| `'requiresApproval'` | Approval is pending or the person needs to enable the app in Login Items on macOS or Startup apps on Windows. |
| `'notFound'` | macOS can't find the app or Windows can't find the startup task. |
| `'unsupported'` | The status is unknown or system policy prevents registration. |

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
- Characters other than letters, digits, `.`, `_`, and `-` in the lock name are replaced with `_`. An empty name throws `Single-instance lockName must be non-empty.` On macOS, a lock file that can't be opened throws `Failed to open single-instance lock file at '<path>' (errno=<n>).`
- `releaseSingleInstanceLock()` gives up the lock. Quitting releases it too.

Treat `onSecondInstance` arguments as untrusted input. On Windows the app registers a key with `AppInstance` and later launches redirect their activation to the primary instance. On macOS the lock is a temporary file and arguments arrive through a distributed notification that any process in the session can post. In sandboxed apps macOS drops the arguments, and the listener receives an empty array.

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

File URLs go to `onOpenFiles` as paths. Other URLs go to `onOpenUrl`, one call per URL. Each queue holds up to 64 events until a listener registers and clears on reload. Windows delivers queued events on the next UI turn. It handles file and protocol activations as well as absolute paths and URLs passed at launch. Register your file types and protocols separately with Windows.

To receive links, declare the URL scheme in `macos/Info.plist`. See [`Info.plist` and entitlements](../building-and-distributing.md#infoplist-and-entitlements). To open documents, including files dropped on the Dock icon, and to appear in Finder's Open With menu, declare document types (`CFBundleDocumentTypes`) there too: the Dock only takes files of types the app declares.

### Recent documents

```ts
DesktopApp.addRecentDocument(`${DesktopApp.getPath('documents')}/Walk notes.md`)
DesktopApp.clearRecentDocuments()
```

Recent documents appear in the Dock icon's menu and Open Recent menu on macOS or the app's Jump List on Windows. Windows requires an absolute path to an existing local document. Clearing the list affects only this app.

## System paths

```ts
const support = DesktopApp.getPath('appData') // ~/Library/Application Support
const notesFolder = `${support}/com.example.fieldnotes`
```

On Windows `home`, `desktop`, `documents` and `downloads` use Windows known folders. `appData` is roaming app data. `cache` and `logs` are `Cache` and `Logs` under the app ID in local app data. `temp` is the user's temporary directory.

| Name | macOS path |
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

`isReducedMotionEnabled()` reads the current setting each time you call it. On Windows it reports whether animation effects are off. Windows locale names use a hyphen, for example `en-US`.

## Accent color

`getAccentColor()` returns the system accent color as a packed `0xRRGGBBAA` number, the same format NitroUI views take for colors.

```tsx
const accent = DesktopApp.getAccentColor()
const label = <Text color={accent}>Selected</Text>
const hex = `#${accent.toString(16).padStart(8, '0')}` // '#007affff'
```

## Displays

`getScreens()` lists the connected displays. macOS frames use points from the top-left of the primary display, like [window positions](windows.md#size-and-position). Windows divides each monitor's coordinates and size by its own scale factor. `visibleFrame` excludes the menu bar and Dock or the Windows taskbar.

```ts
const main = DesktopApp.getScreens().find((screen) => screen.isPrimary)
if (isMacOS() && main !== undefined) {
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
| `'willSleep'` | The computer is about to sleep. |
| `'didWake'` | The computer woke from sleep. |
| `'screensDidSleep'` | The displays turned off. |
| `'screensDidWake'` | The displays turned on. |
| `'sessionDidResignActive'` | The user switched away or the Windows session locked or disconnected. |
| `'sessionDidBecomeActive'` | The session became active again, including a Windows unlock or reconnect. |

## On iOS and Android

Every `DesktopApp` call throws when `isDesktopSupported()` is `false`. `getActivationPolicy` and `setActivationPolicy` throw when `isMacOS()` is `false`.

## Types

```ts
const DesktopApp: {
  setDockBadge(label: string): void
  getDockBadge(): string
  bounceDock(type?: BounceType): number
  cancelBounceDock(requestId: number): void
  // macOS only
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
| `visibleFrame` | `WindowFrame` | The display's usable work area. |
| `scaleFactor` | `number` | Pixels per point, such as `2` on Retina displays. |
| `isPrimary` | `boolean` | `true` for the primary display. |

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
