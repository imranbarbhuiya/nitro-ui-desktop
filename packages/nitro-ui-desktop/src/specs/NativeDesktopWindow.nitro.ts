import { iOS, type HybridObject } from 'nitro-core'
import type { View, ViewController } from 'nitro-ui-renderer/hybrids'
import type {
  DesktopSubscription,
  DesktopWindowOptions,
  LastWindowClosePolicy,
  TitleBarStyle,
  WindowFrame,
  WindowPosition,
  WindowSize,
  WindowVibrancy,
} from './DesktopTypes'

export * from '#nitro/NativeDesktopWindow'

@iOS({ language: 'swift', implementation: { className: 'HybridDesktopWindow' } })
export declare class NativeDesktopWindow extends HybridObject {
  public constructor(rootViewController: ViewController, options: DesktopWindowOptions)

  readonly id: string
  title: string
  readonly isVisible: boolean
  readonly isFocused: boolean
  readonly isFullscreen: boolean
  readonly isMinimized: boolean
  alwaysOnTop: boolean
  resizable: boolean
  closable: boolean
  minimizable: boolean
  vibrancy: WindowVibrancy
  titleBarStyle: TitleBarStyle

  getFrame(): WindowFrame
  setFrame(frame: WindowFrame): void
  setSize(width: number, height: number): void
  setPosition(x: number, y: number): void
  setMinSize(width: number, height: number): void
  setMaxSize(width: number, height: number): void

  show(): void
  hide(): void
  focus(): void
  minimize(): void
  setFullscreen(fullscreen: boolean): void
  close(): void
  destroy(): void

  addDragRegion(view: View): DesktopSubscription
  setShouldCloseHandler(handler?: () => boolean): void

  addOnFocusListener(listener: () => void): DesktopSubscription
  addOnBlurListener(listener: () => void): DesktopSubscription
  addOnMoveListener(listener: (position: WindowPosition) => void): DesktopSubscription
  addOnResizeListener(listener: (size: WindowSize) => void): DesktopSubscription
  addOnCloseListener(listener: () => void): DesktopSubscription
  addOnFullscreenChangeListener(listener: (isFullscreen: boolean) => void): DesktopSubscription

  static setLastWindowClosePolicy(policy: LastWindowClosePolicy): void
  static getLastWindowClosePolicy(): LastWindowClosePolicy
  static getOpenWindowCount(): number
  static getLiveNativeWindowCount(): number
  static addWindowDragRegion(view: View): DesktopSubscription
}
