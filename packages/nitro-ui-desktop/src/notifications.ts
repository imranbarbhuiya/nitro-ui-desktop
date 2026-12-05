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

  /** Requests notification authorization from the OS (may display a system prompt). */
  requestPermission(): Promise<NotificationPermission> {
    assertDesktopSupported('DesktopNotifications.requestPermission')
    return NativeDesktopNotifications.requestPermission()
  },

  /**
   * Schedules a local notification (presented as banner + list even while the app is frontmost,
   * without sound). Rejects if permission has not been granted.
   */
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
