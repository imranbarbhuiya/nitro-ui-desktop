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
export {
  DesktopViewAttachment,
  attachDesktopInteraction,
  useDesktopInteraction,
  type DesktopInteractionOptions,
} from './interaction'
export type {
  ActivationPolicy,
  BounceType,
  CursorStyle,
  DesktopKeyEvent,
  DesktopPointerEvent,
  DesktopSubscription,
  DesktopWindowOptions,
  DisplayInfo,
  DragDropPayload,
  DropEvent,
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
  PointerButton,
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
