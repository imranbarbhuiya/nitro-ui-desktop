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
export type {
  DesktopSubscription,
  DesktopWindowOptions,
  LastWindowClosePolicy,
  TitleBarStyle,
  WindowFrame,
  WindowPosition,
  WindowSize,
  WindowVibrancy,
} from './specs/DesktopTypes'
