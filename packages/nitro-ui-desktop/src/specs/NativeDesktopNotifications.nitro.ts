import { iOS, type HybridObject } from 'nitro-core'
import type {
  DesktopSubscription,
  NotificationClickEvent,
  NotificationOptions,
  NotificationPermission,
} from './DesktopTypes'

export * from '#nitro/NativeDesktopNotifications'

@iOS({ language: 'swift', implementation: { className: 'HybridDesktopNotifications' } })
export declare class NativeDesktopNotifications extends HybridObject {
  static getPermissionStatus(): Promise<NotificationPermission>
  static requestPermission(): Promise<NotificationPermission>
  static show(options: NotificationOptions): Promise<string>
  static cancel(id: string): void
  static addOnClickListener(listener: (event: NotificationClickEvent) => void): DesktopSubscription
}
