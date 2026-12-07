# Notifications

Ask for permission, show local notifications with action buttons, and respond when people click them.

`DesktopNotifications` uses `UNUserNotificationCenter`. Notifications show as a banner and stay in Notification Center, even while your app is in front, and they play no sound.

## Requirements

- The app must run from its built `.app` bundle with a bundle identifier. Every app the CLI builds qualifies. A bare executable outside an `.app`, such as a test binary, can't use notifications.
- The person must allow notifications. macOS asks the first time you call `requestPermission()`. Ad hoc signed Debug builds need that permission too.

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
    actions: [{ id: 'reveal', title: 'Show in Finder' }],
  })
}
```

`show` resolves with the notification's ID once macOS accepts it. It rejects when permission hasn't been granted:

```text
Notification delivery blocked: authorizationStatus=<n>. Grant notification permission first (ad-hoc signed .app bundles require explicit user authorization).
```

and when the app isn't running from a bundle:

```text
Local notifications require running from a macOS .app bundle with a valid CFBundleIdentifier.
```

## Handle clicks

Register one listener at startup. It runs when someone clicks a notification or one of its action buttons. `actionId` is the `id` of the button they clicked, or `'default'` when they clicked the notification itself.

```tsx
import { useEffect } from 'react'
import { DesktopNotifications, DesktopShell, isDesktopSupported } from 'nitro-ui-desktop'

export function useNotificationClicks(exportPath: () => string | undefined) {
  useEffect(() => {
    if (!isDesktopSupported()) return
    const sub = DesktopNotifications.onClick(({ id, actionId }) => {
      const path = exportPath()
      if (actionId === 'reveal' && path !== undefined) {
        DesktopShell.revealInFileManager(path)
      }
    })
    return () => sub.remove()
  }, [exportPath])
}
```

Clicking an action button brings the app to the front.

A click that arrives while no `onClick` listener is registered is queued and delivered to the next listener. To receive the click that launched the app, register `onClick` while the bundle first runs, at module scope, so the notification delegate is installed before the app finishes launching:

```ts
import { DesktopNotifications, isDesktopSupported } from 'nitro-ui-desktop'

if (isDesktopSupported()) {
  DesktopNotifications.onClick(({ id, actionId }) => {
    openNoteFromNotification(id, actionId)
  })
}
```

## Replace or remove a notification

Pass your own `id` to replace an earlier notification with the same ID, such as a progress update. `cancel(id)` removes a notification, whether it's still pending or already showing.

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
| `'provisional'` | Notifications are delivered quietly to Notification Center. You can show them. |
| `'denied'` | The person turned notifications off. Only they can turn them back on, in System Settings > Notifications. |
| `'unavailable'` | The app isn't running from an `.app` bundle with a bundle identifier. |

`requestPermission()` asks for alerts, sounds, and badges, and resolves with the new state. When the person has already answered, it resolves with their answer without asking again.

Granting notification permission also covers badges. If your app uses notifications, macOS may not show a [Dock badge](app.md#dock-and-activation-policy) until permission is granted.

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
| `actions` | `NotificationAction[]` | None | Buttons shown on the notification. |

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
| `destructive` | `boolean` | `false` | Draw the button as destructive. |

```ts
type NotificationClickEvent = {
  id: string
  actionId: string
}

type NotificationPermission = 'notDetermined' | 'denied' | 'authorized' | 'provisional' | 'unavailable'
```
