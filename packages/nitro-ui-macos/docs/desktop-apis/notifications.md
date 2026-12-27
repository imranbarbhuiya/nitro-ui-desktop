# Notifications

Check permission, show silent local notifications with action buttons and handle clicks on macOS and Windows.

## Requirements

- **Windows** uses the Windows App SDK's `AppNotificationManager`. [Run the app without administrator privileges](https://learn.microsoft.com/en-us/windows/apps/windows-app-sdk/notifications/app-notifications/app-notifications-quickstart). Both permission methods read the current Windows setting without prompting.
- **macOS** uses `UNUserNotificationCenter`. Launch the built `.app` with a bundle identifier. macOS asks for permission the first time you call `requestPermission()`, including in ad hoc signed Debug builds. The app requests banners even while in front.

## Show a notification

```ts
import { DesktopNotifications, isDesktopSupported } from 'nitro-ui-desktop'

export async function notifyExportFinished(fileName: string): Promise<void> {
  if (!isDesktopSupported()) return

  let permission = await DesktopNotifications.getPermissionStatus()
  if (permission === 'notDetermined') {
    permission = await DesktopNotifications.requestPermission()
  }
  if (permission !== 'authorized' && permission !== 'provisional') return

  await DesktopNotifications.show({
    title: 'Export finished',
    subtitle: fileName,
    body: 'Saved to your Downloads folder.',
    actions: [{ id: 'reveal', title: 'Show in folder' }],
  })
}
```

`show()` returns the notification ID once the system accepts the request. It rejects if notifications are disabled or unavailable. Windows also rejects requests with more than five actions. System settings can suppress the banner even when the request succeeds.

## Handle clicks

Register one listener at startup. It runs when someone clicks a notification or one of its action buttons. `actionId` is the `id` of the button they clicked, or `'default'` when they clicked the notification itself.

```tsx
import { useEffect } from 'react'
import { DesktopNotifications, DesktopShell, isDesktopSupported } from 'nitro-ui-desktop'

export function useNotificationClicks(exportPath: () => string | undefined) {
  useEffect(() => {
    if (!isDesktopSupported()) return
    const sub = DesktopNotifications.onClick(({ actionId }) => {
      const path = exportPath()
      if (actionId === 'reveal' && path !== undefined) {
        DesktopShell.revealInFileManager(path)
      }
    })
    return () => sub.remove()
  }, [exportPath])
}
```

Clicking an action asks the system to bring the app to the front. Clicks wait for a listener. Windows keeps the latest 64 pending clicks. To handle a click that launches the app, register `onClick` at module scope during startup. This also installs the macOS notification delegate before launch finishes.

```ts
import { DesktopNotifications, isDesktopSupported } from 'nitro-ui-desktop'

if (isDesktopSupported()) {
  DesktopNotifications.onClick(({ id, actionId }) => {
    openNoteFromNotification(id, actionId)
  })
}
```

### Windows activation

An unpackaged app registers with Windows through the SDK when it first uses notifications. Windows App SDK 2.7.2 keeps the first executable path registered for an app ID. If you move the app, clicking a notification while the app is closed can start the old copy or fail to open anything.

For zip builds, install updates in the same folder and keep the same executable name. Give Debug builds a different `appId` if you run them alongside the distributed app.

Use MSIX for upgrades. With `nitro-ui-desktop` installed, `nitro-ui-windows package --format msix` adds the toast activator and its matching COM server to the package manifest. Keep both entries if you customize the manifest so Windows can launch the app when someone clicks a notification.

## Replace or remove a notification

Reuse an `id` to replace an earlier notification, such as a progress update. `cancel(id)` requests removal. Windows processes removals and later `show()` calls in order, so canceling an ID won't remove a subsequent notification with the same ID.

```ts
await DesktopNotifications.show({ id: 'sync', title: 'Syncing', body: '12 of 40 notes' })
await DesktopNotifications.show({ id: 'sync', title: 'Syncing', body: '30 of 40 notes' })
DesktopNotifications.cancel('sync')
```

## Permission states

| Value | Meaning |
| --- | --- |
| `'notDetermined'` | macOS hasn't asked yet. Call `requestPermission()`. |
| `'authorized'` | Notifications are allowed. |
| `'provisional'` | macOS delivers notifications quietly to Notification Center. |
| `'denied'` | Notifications are off in system settings or blocked by Windows policy. |
| `'unavailable'` | The macOS bundle lacks an identifier, or Windows can't register the app or read its notification settings. |

On Windows, check **Settings > System > Notifications** if permission is denied. On macOS, `requestPermission()` asks for alerts, sounds and badges. After the first answer, change permission in **System Settings > Notifications**. macOS may hide the [Dock badge](app.md#dock-and-activation-policy) until permission is granted.

## On iOS and Android

Every `DesktopNotifications` call throws when `isDesktopSupported()` is `false`.

## Types

```ts
const DesktopNotifications: {
  getPermissionStatus(): Promise<NotificationPermission>
  requestPermission(): Promise<NotificationPermission>
  show(options: NotificationOptions): Promise<string>
  cancel(id: string): void
  onClick(listener: (event: NotificationClickEvent) => void): DesktopSubscription
}
```

```ts
type NotificationOptions = {
  id?: string
  title: string
  subtitle?: string
  body?: string
  actions?: NotificationAction[]
}
```

| Option | Type | Default | Description |
| --- | --- | --- | --- |
| `id` | `string` | Generated | Notification ID. Showing another notification with the same ID replaces it. |
| `title` | `string` | Required | Bold first line. |
| `subtitle` | `string` | None | Second line. |
| `body` | `string` | None | Main text. |
| `actions` | `NotificationAction[]` | None | Buttons shown on the notification. Windows accepts up to five. |

```ts
type NotificationAction = {
  id: string
  title: string
  destructive?: boolean
}
```

| Field | Type | Default | Description |
| --- | --- | --- | --- |
| `id` | `string` | Required | Reported as `actionId` when the button is clicked. |
| `title` | `string` | Required | Button title. |
| `destructive` | `boolean` | `false` | Use destructive styling where the system supports it. |

```ts
type NotificationClickEvent = {
  id: string
  actionId: string
}

type NotificationPermission = 'notDetermined' | 'denied' | 'authorized' | 'provisional' | 'unavailable'
```
