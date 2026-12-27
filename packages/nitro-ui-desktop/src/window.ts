import { createElement, useEffect, useState, type ReactElement } from 'react'
import { renderRoot, ViewController, type ViewSpec } from 'nitro-ui-renderer'
import { assertDesktopSupported } from './platform'
import type {
  DesktopSubscription,
  DesktopWindowOptions,
  LastWindowClosePolicy,
  TitleBarStyle,
  WindowFrame,
  WindowPosition,
  WindowSize,
  WindowVibrancy,
} from './specs/DesktopTypes'
import { NativeDesktopWindow } from './specs/NativeDesktopWindow.nitro'

interface RootUnmountChannel {
  setMounted: ((mounted: boolean) => void) | undefined
  /** Set when the window closes, which can be before React has mounted the root. */
  closed: boolean
}

function DesktopWindowRootHost({
  channel,
  content,
}: {
  channel: RootUnmountChannel
  content: ReactElement
}) {
  const [mounted, setMounted] = useState(() => !channel.closed)

  useEffect(() => {
    // The window closed between this root's first render and this effect.
    if (channel.closed) {
      setMounted(false)
      return
    }
    channel.setMounted = setMounted
    return () => {
      channel.setMounted = undefined
    }
  }, [channel])

  if (!mounted) {
    return null
  }
  return content
}

export class DesktopWindow {
  private readonly nativeWindow: NativeDesktopWindow
  private readonly unmountChannel: RootUnmountChannel
  private closeSubscription: DesktopSubscription | undefined
  private isClosed = false

  /** @internal */
  constructor(nativeWindow: NativeDesktopWindow, unmountChannel: RootUnmountChannel) {
    this.nativeWindow = nativeWindow
    this.unmountChannel = unmountChannel
    this.closeSubscription = nativeWindow.addOnCloseListener(() => {
      this.handleNativeClose()
    })
  }

  /** @internal Exposed for dialogs with a parent window within nitro-ui-desktop. */
  getNativeWindow(): NativeDesktopWindow {
    return this.nativeWindow
  }

  get id(): string {
    return this.nativeWindow.id
  }

  get title(): string {
    return this.nativeWindow.title
  }

  set title(value: string) {
    this.nativeWindow.title = value
  }

  get isVisible(): boolean {
    return this.nativeWindow.isVisible
  }

  get isFocused(): boolean {
    return this.nativeWindow.isFocused
  }

  get isFullscreen(): boolean {
    return this.nativeWindow.isFullscreen
  }

  get isMinimized(): boolean {
    return this.nativeWindow.isMinimized
  }

  get alwaysOnTop(): boolean {
    return this.nativeWindow.alwaysOnTop
  }

  set alwaysOnTop(value: boolean) {
    this.nativeWindow.alwaysOnTop = value
  }

  get resizable(): boolean {
    return this.nativeWindow.resizable
  }

  set resizable(value: boolean) {
    this.nativeWindow.resizable = value
  }

  get closable(): boolean {
    return this.nativeWindow.closable
  }

  set closable(value: boolean) {
    this.nativeWindow.closable = value
  }

  get minimizable(): boolean {
    return this.nativeWindow.minimizable
  }

  set minimizable(value: boolean) {
    this.nativeWindow.minimizable = value
  }

  get vibrancy(): WindowVibrancy {
    return this.nativeWindow.vibrancy
  }

  set vibrancy(value: WindowVibrancy) {
    this.nativeWindow.vibrancy = value
  }

  get titleBarStyle(): TitleBarStyle {
    return this.nativeWindow.titleBarStyle
  }

  set titleBarStyle(value: TitleBarStyle) {
    this.nativeWindow.titleBarStyle = value
  }

  getFrame(): WindowFrame {
    return this.nativeWindow.getFrame()
  }

  setFrame(frame: WindowFrame): void {
    this.nativeWindow.setFrame(frame)
  }

  setSize(width: number, height: number): void {
    this.nativeWindow.setSize(width, height)
  }

  setPosition(x: number, y: number): void {
    this.nativeWindow.setPosition(x, y)
  }

  setMinSize(width: number, height: number): void {
    this.nativeWindow.setMinSize(width, height)
  }

  setMaxSize(width: number, height: number): void {
    this.nativeWindow.setMaxSize(width, height)
  }

  show(): void {
    this.nativeWindow.show()
  }

  hide(): void {
    this.nativeWindow.hide()
  }

  focus(): void {
    this.nativeWindow.focus()
  }

  minimize(): void {
    this.nativeWindow.minimize()
  }

  setFullscreen(fullscreen: boolean): void {
    this.nativeWindow.setFullscreen(fullscreen)
  }

  /** Requests window close, honoring any registered close interceptor. */
  close(): void {
    if (this.isClosed) return
    this.nativeWindow.close()
  }

  /** Forces immediate close, unmounting the React root and releasing all native resources. */
  destroy(): void {
    if (this.isClosed) return
    this.handleNativeClose()
    this.nativeWindow.destroy()
  }

  /** Turns any NitroUI View into a native window drag region (useful with hidden/transparent title bars). */
  addDragRegion(view: ViewSpec): DesktopSubscription {
    return this.nativeWindow.addDragRegion(view)
  }

  /** Intercepts close attempts. Return `false` to prevent closing. Pass `undefined` to clear. */
  setShouldCloseHandler(handler?: () => boolean): void {
    this.nativeWindow.setShouldCloseHandler(handler)
  }

  onFocus(listener: () => void): DesktopSubscription {
    return this.nativeWindow.addOnFocusListener(listener)
  }

  onBlur(listener: () => void): DesktopSubscription {
    return this.nativeWindow.addOnBlurListener(listener)
  }

  onMove(listener: (position: WindowPosition) => void): DesktopSubscription {
    return this.nativeWindow.addOnMoveListener(listener)
  }

  onResize(listener: (size: WindowSize) => void): DesktopSubscription {
    return this.nativeWindow.addOnResizeListener(listener)
  }

  onClose(listener: () => void): DesktopSubscription {
    return this.nativeWindow.addOnCloseListener(listener)
  }

  onFullscreenChange(listener: (isFullscreen: boolean) => void): DesktopSubscription {
    return this.nativeWindow.addOnFullscreenChangeListener(listener)
  }

  private handleNativeClose(): void {
    if (this.isClosed) return
    this.isClosed = true
    this.unmountChannel.closed = true
    const triggerUnmount = this.unmountChannel.setMounted
    this.unmountChannel.setMounted = undefined
    if (triggerUnmount !== undefined) {
      triggerUnmount(false)
    }
    this.closeSubscription?.remove()
    this.closeSubscription = undefined
  }
}

/**
 * Opens a new native desktop window with its own independent React root sharing
 * the current JS runtime via `nitro-ui-renderer`'s public `ViewController` and `renderRoot`.
 */
export function createDesktopWindow(
  options: DesktopWindowOptions,
  render: (win: DesktopWindow) => ReactElement,
): DesktopWindow {
  assertDesktopSupported('createDesktopWindow')
  const controller = new ViewController()
  if (options.vibrancy === undefined || options.vibrancy === 'none') {
    controller.view.setBackgroundColor(0xffffffff)
  } else {
    controller.view.setBackgroundColor(undefined)
  }
  const channel: RootUnmountChannel = { setMounted: undefined, closed: false }
  const nativeWindow = new NativeDesktopWindow(controller, options)
  const desktopWindow = new DesktopWindow(nativeWindow, channel)
  try {
    const content = render(desktopWindow)
    renderRoot(
      createElement(DesktopWindowRootHost, {
        channel: channel,
        content: content,
      }),
      controller,
    )
  } catch (error) {
    // The native registry already owns this window, but the caller will never receive its handle.
    desktopWindow.destroy()
    throw error
  }
  return desktopWindow
}

/**
 * Lets the user drag the window that shows `view` by dragging the view, in any window including
 * the main one. For windows from {@linkcode createDesktopWindow}, `DesktopWindow.addDragRegion`
 * also removes the region when the window closes.
 */
export function addWindowDragRegion(view: ViewSpec): DesktopSubscription {
  assertDesktopSupported('addWindowDragRegion')
  return NativeDesktopWindow.addWindowDragRegion(view)
}

export const DesktopWindowManager = {
  setLastWindowClosePolicy(policy: LastWindowClosePolicy): void {
    assertDesktopSupported('DesktopWindowManager.setLastWindowClosePolicy')
    NativeDesktopWindow.setLastWindowClosePolicy(policy)
  },

  getLastWindowClosePolicy(): LastWindowClosePolicy {
    assertDesktopSupported('DesktopWindowManager.getLastWindowClosePolicy')
    return NativeDesktopWindow.getLastWindowClosePolicy()
  },

  getOpenWindowCount(): number {
    assertDesktopSupported('DesktopWindowManager.getOpenWindowCount')
    return NativeDesktopWindow.getOpenWindowCount()
  },

  /** @internal Counts native windows not yet deallocated; used by leak checks. */
  getLiveNativeWindowCount(): number {
    assertDesktopSupported('DesktopWindowManager.getLiveNativeWindowCount')
    return NativeDesktopWindow.getLiveNativeWindowCount()
  },
}
