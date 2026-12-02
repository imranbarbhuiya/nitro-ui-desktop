export type DesktopSubscription = {
  remove: () => void
}

export type WindowFrame = {
  x: number
  y: number
  width: number
  height: number
}

export type WindowSize = {
  width: number
  height: number
}

export type WindowPosition = {
  x: number
  y: number
}

export type TitleBarStyle = 'default' | 'hidden' | 'transparent' | 'hiddenInset'

/**
 * Background backdrop material for desktop windows.
 * macOS maps these to native vibrancy materials; other platforms may support a subset
 * or reject unsupported values.
 */
export type WindowVibrancy =
  | 'none'
  | 'window'
  | 'sidebar'
  | 'hud'
  | 'popover'
  | 'sheet'
  | 'underWindow'
  | 'header'

export type LastWindowClosePolicy = 'keepRunning' | 'quit'

export type DesktopWindowOptions = {
  title?: string
  width?: number
  height?: number
  x?: number
  y?: number
  minWidth?: number
  minHeight?: number
  maxWidth?: number
  maxHeight?: number
  resizable?: boolean
  closable?: boolean
  minimizable?: boolean
  fullscreen?: boolean
  alwaysOnTop?: boolean
  titleBarStyle?: TitleBarStyle
  vibrancy?: WindowVibrancy
  frameAutosaveName?: string
  show?: boolean
}

// MARK: - Menus

export type MenuItemRole =
  | 'none'
  | 'about'
  | 'hide'
  | 'hideOthers'
  | 'unhide'
  | 'quit'
  | 'undo'
  | 'redo'
  | 'cut'
  | 'copy'
  | 'paste'
  | 'delete'
  | 'selectAll'
  | 'close'
  | 'minimize'
  | 'zoom'
  | 'toggleFullscreen'
  | 'front'

export type MenuItemType = 'normal' | 'separator' | 'submenu'

export type FlatMenuItem = {
  id: string
  parentId?: string
  type: MenuItemType
  label?: string
  role?: MenuItemRole
  shortcut?: string
  enabled?: boolean
  checked?: boolean
}

// MARK: - Tray

export type TrayClickButton = 'left' | 'right'

export type TrayOptions = {
  title?: string
  tooltip?: string
  iconPath?: string
  symbolName?: string
  isTemplate?: boolean
}

// MARK: - Dialogs

export type FileFilter = {
  name: string
  extensions: string[]
}

export type OpenDialogOptions = {
  title?: string
  message?: string
  defaultPath?: string
  canChooseFiles?: boolean
  canChooseDirectories?: boolean
  allowsMultipleSelection?: boolean
  filters?: FileFilter[]
}

export type OpenDialogResult = {
  canceled: boolean
  paths: string[]
}

export type SaveDialogOptions = {
  title?: string
  message?: string
  defaultPath?: string
  defaultFileName?: string
  filters?: FileFilter[]
}

export type SaveDialogResult = {
  canceled: boolean
  path?: string
}

export type MessageBoxStyle = 'info' | 'warning' | 'critical'

export type MessageBoxOptions = {
  title: string
  message?: string
  style?: MessageBoxStyle
  buttons?: string[]
}

export type MessageBoxResult = {
  buttonIndex: number
}

// MARK: - Notifications

export type NotificationPermission =
  | 'notDetermined'
  | 'denied'
  | 'authorized'
  | 'provisional'
  | 'unavailable'

export type NotificationAction = {
  id: string
  title: string
  destructive?: boolean
}

export type NotificationOptions = {
  id?: string
  title: string
  subtitle?: string
  body?: string
  actions?: NotificationAction[]
}

export type NotificationClickEvent = {
  id: string
  actionId: string
}

// MARK: - App & System

/** macOS-only activation policy; unsupported on other platforms. */
export type ActivationPolicy = 'regular' | 'accessory' | 'prohibited'

/** macOS-only dock attention bounce type; unsupported on other platforms. */
export type BounceType = 'informational' | 'critical'

export type LaunchAtLoginStatus =
  | 'enabled'
  | 'disabled'
  | 'requiresApproval'
  | 'notFound'
  | 'unsupported'

export type SystemPathName =
  | 'home'
  | 'desktop'
  | 'documents'
  | 'downloads'
  | 'temp'
  | 'appData'
  | 'cache'
  | 'logs'

export type DisplayInfo = {
  id: string
  name: string
  frame: WindowFrame
  visibleFrame: WindowFrame
  scaleFactor: number
  isPrimary: boolean
}

export type PowerEventType =
  | 'willSleep'
  | 'didWake'
  | 'screensDidSleep'
  | 'screensDidWake'
  | 'sessionDidResignActive'
  | 'sessionDidBecomeActive'

// MARK: - View Pointer, Keyboard, Focus, and Drag-and-Drop Attachments

export type CursorStyle =
  | 'default'
  | 'pointer'
  | 'text'
  | 'crosshair'
  | 'grab'
  | 'grabbing'
  | 'notAllowed'
  | 'resizeLeftRight'
  | 'resizeUpDown'
  | 'copy'

export type PointerButton = 'left' | 'right' | 'middle'

export type DesktopPointerEvent = {
  x: number
  y: number
  windowX: number
  windowY: number
  button: PointerButton
  clickCount: number
  shift: boolean
  control: boolean
  alt: boolean
  meta: boolean
}

export type DesktopKeyEvent = {
  key: string
  code: number
  isRepeat: boolean
  shift: boolean
  control: boolean
  alt: boolean
  meta: boolean
}

export type DragDropPayload = {
  text?: string
  files: string[]
}

export type DropEvent = {
  x: number
  y: number
  text?: string
  files: string[]
}
