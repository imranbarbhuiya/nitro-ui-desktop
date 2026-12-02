export {
  isDesktopSupported,
  isMacOS,
  assertDesktopSupported,
  assertMacOSSupported,
} from './platform'
export {
  DesktopWindow,
  DesktopWindowManager,
  createDesktopWindow,
} from './window'
export { DesktopMenu, type MenuItem, type SetApplicationMenuOptions } from './menu'
export { DesktopTray } from './tray'
export {
  DesktopDialog,
  type OpenDialogParams,
  type SaveDialogParams,
  type MessageBoxParams,
} from './dialog'
export { DesktopClipboard, getDesktopClipboard } from './clipboard'
export { DesktopNotifications } from './notifications'
export { DesktopShell } from './shell'
export { DesktopApp } from './app'
export { DesktopShortcuts } from './shortcuts'
export type {
  ActivationPolicy,
  BounceType,
  DesktopSubscription,
  DesktopWindowOptions,
  DisplayInfo,
  FileFilter,
  FlatMenuItem,
  LastWindowClosePolicy,
  LaunchAtLoginStatus,
  MenuItemRole,
  MenuItemType,
  MessageBoxOptions,
  MessageBoxResult,
  MessageBoxStyle,
  NotificationAction,
  NotificationClickEvent,
  NotificationOptions,
  NotificationPermission,
  OpenDialogOptions,
  OpenDialogResult,
  PowerEventType,
  SaveDialogOptions,
  SaveDialogResult,
  SystemPathName,
  TitleBarStyle,
  TrayClickButton,
  TrayOptions,
  WindowFrame,
  WindowPosition,
  WindowSize,
  WindowVibrancy,
} from './specs/DesktopTypes'
