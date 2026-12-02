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
