import { assertDesktopSupported } from './platform'
import type {
  DesktopSubscription,
  NotificationClickEvent,
  NotificationOptions,
  NotificationPermission,
} from './specs/DesktopTypes'
import { NativeDesktopNotifications } from './specs/NativeDesktopNotifications.nitro'

export const DesktopNotifications = {
  /** Queries current notification permission without displaying a system prompt. */
  getPermissionStatus(): Promise<NotificationPermission> {
    assertDesktopSupported('DesktopNotifications.getPermissionStatus')
    return NativeDesktopNotifications.getPermissionStatus()
  },

  /** Requests authorization on macOS. Windows returns the current setting without prompting. */
  requestPermission(): Promise<NotificationPermission> {
    assertDesktopSupported('DesktopNotifications.requestPermission')
    return NativeDesktopNotifications.requestPermission()
  },

  /** Sends a silent local notification. Rejects when notifications are unavailable or disabled. */
  show(options: NotificationOptions): Promise<string> {
    assertDesktopSupported('DesktopNotifications.show')
    return NativeDesktopNotifications.show(options)
  },

  cancel(id: string): void {
    assertDesktopSupported('DesktopNotifications.cancel')
    NativeDesktopNotifications.cancel(id)
  },

  onClick(listener: (event: NotificationClickEvent) => void): DesktopSubscription {
    assertDesktopSupported('DesktopNotifications.onClick')
    return NativeDesktopNotifications.addOnClickListener(listener)
  },
}
