import { useEffect, useRef, type RefObject } from 'react'
import type { ViewSpec } from 'nitro-ui-renderer'
import { assertDesktopSupported } from './platform'
import type {
  CursorStyle,
  DesktopKeyEvent,
  DesktopPointerEvent,
  DragDropPayload,
  DropEvent,
} from './specs/DesktopTypes'
import { NativeDesktopViewAttachment } from './specs/NativeDesktopViewAttachment.nitro'

export interface DesktopInteractionOptions {
  cursor?: CursorStyle
  tooltip?: string
  focusable?: boolean
  showsFocusRing?: boolean
  acceptsDrop?: boolean
  dragSource?: DragDropPayload
  onHoverChange?: (hovered: boolean, x: number, y: number) => void
  onPointerMove?: (x: number, y: number) => void
  onSecondaryClick?: (event: DesktopPointerEvent) => void
  onMiddleClick?: (event: DesktopPointerEvent) => void
  onFocusChange?: (focused: boolean) => void
  /** Return `true` to mark the key event handled. */
  onKeyDown?: (event: DesktopKeyEvent) => boolean
  onKeyUp?: (event: DesktopKeyEvent) => void
  onDragHoverChange?: (draggingOver: boolean) => void
  onDrop?: (event: DropEvent) => void
  onDragStart?: () => void
  onDragEnd?: (succeeded: boolean) => void
}

export class DesktopViewAttachment {
  private readonly nativeAttachment: NativeDesktopViewAttachment
  private options: DesktopInteractionOptions = {}

  constructor(view: ViewSpec, options?: DesktopInteractionOptions) {
    assertDesktopSupported('DesktopViewAttachment')
    this.nativeAttachment = new NativeDesktopViewAttachment(view)
    if (options !== undefined) {
      this.update(options)
    }
  }

  get cursor(): CursorStyle {
    return this.nativeAttachment.cursor
  }

  set cursor(value: CursorStyle) {
    this.options = { ...this.options, cursor: value }
    this.nativeAttachment.cursor = value
  }

  get tooltip(): string | undefined {
    return this.nativeAttachment.tooltip
  }

  set tooltip(value: string | undefined) {
    this.options = { ...this.options, tooltip: value }
    this.nativeAttachment.tooltip = value
  }

  get focusable(): boolean {
    return this.nativeAttachment.focusable
  }

  set focusable(value: boolean) {
    this.options = { ...this.options, focusable: value }
    this.nativeAttachment.focusable = value
  }

  get showsFocusRing(): boolean {
    return this.nativeAttachment.showsFocusRing
  }

  set showsFocusRing(value: boolean) {
    this.options = { ...this.options, showsFocusRing: value }
    this.nativeAttachment.showsFocusRing = value
  }

  get isFocused(): boolean {
    return this.nativeAttachment.isFocused
  }

  get acceptsDrop(): boolean {
    return this.nativeAttachment.acceptsDrop
  }

  set acceptsDrop(value: boolean) {
    this.options = { ...this.options, acceptsDrop: value }
    this.nativeAttachment.acceptsDrop = value
  }

  focus(): boolean {
    return this.nativeAttachment.focus()
  }

  blur(): boolean {
    return this.nativeAttachment.blur()
  }

  /**
   * Applies `options`, touching only the native settings that changed. Callbacks are called
   * through wrappers that read the latest options, so passing new function instances on every
   * render costs nothing; only adding or removing a callback reaches native code.
   */
  update(options: DesktopInteractionOptions): void {
    const previous = this.options
    this.options = options
    const native = this.nativeAttachment
    if (options.cursor !== previous.cursor) native.cursor = options.cursor ?? 'default'
    if (options.tooltip !== previous.tooltip) native.tooltip = options.tooltip
    if (options.focusable !== previous.focusable) native.focusable = options.focusable ?? false
    if (options.showsFocusRing !== previous.showsFocusRing) native.showsFocusRing = options.showsFocusRing ?? true
    if (options.acceptsDrop !== previous.acceptsDrop) native.acceptsDrop = options.acceptsDrop ?? false
    if (options.dragSource !== previous.dragSource) native.setDragSource(options.dragSource)

    const added = (key: keyof DesktopInteractionOptions): boolean | undefined => {
      const has = options[key] !== undefined
      return has === (previous[key] !== undefined) ? undefined : has
    }
    const latest = (): DesktopInteractionOptions => this.options
    let has = added('onHoverChange')
    if (has !== undefined) native.setOnHoverChange(has ? (hovered, x, y) => latest().onHoverChange?.(hovered, x, y) : undefined)
    has = added('onPointerMove')
    if (has !== undefined) native.setOnPointerMove(has ? (x, y) => latest().onPointerMove?.(x, y) : undefined)
    has = added('onSecondaryClick')
    if (has !== undefined) native.setOnSecondaryClick(has ? (event) => latest().onSecondaryClick?.(event) : undefined)
    has = added('onMiddleClick')
    if (has !== undefined) native.setOnMiddleClick(has ? (event) => latest().onMiddleClick?.(event) : undefined)
    has = added('onFocusChange')
    if (has !== undefined) native.setOnFocusChange(has ? (focused) => latest().onFocusChange?.(focused) : undefined)
    has = added('onKeyDown')
    if (has !== undefined) native.setOnKeyDown(has ? (event) => latest().onKeyDown?.(event) ?? false : undefined)
    has = added('onKeyUp')
    if (has !== undefined) native.setOnKeyUp(has ? (event) => latest().onKeyUp?.(event) : undefined)
    has = added('onDragHoverChange')
    if (has !== undefined) native.setOnDragHoverChange(has ? (over) => latest().onDragHoverChange?.(over) : undefined)
    has = added('onDrop')
    if (has !== undefined) native.setOnDrop(has ? (event) => latest().onDrop?.(event) : undefined)
    has = added('onDragStart')
    if (has !== undefined) native.setOnDragStart(has ? () => latest().onDragStart?.() : undefined)
    has = added('onDragEnd')
    if (has !== undefined) native.setOnDragEnd(has ? (succeeded) => latest().onDragEnd?.(succeeded) : undefined)
  }

  detach(): void {
    this.nativeAttachment.detach()
  }
}

export function attachDesktopInteraction(
  view: ViewSpec,
  options?: DesktopInteractionOptions,
): DesktopViewAttachment {
  return new DesktopViewAttachment(view, options)
}

/**
 * React hook attaching desktop pointer, hover, cursor, tooltip, focus ring, keyboard,
 * and drag-and-drop capabilities to any existing NitroUI `View` via its ref.
 */
export function useDesktopInteraction(
  viewRef: RefObject<ViewSpec | null>,
  options: DesktopInteractionOptions,
): RefObject<DesktopViewAttachment | null> {
  const attachmentRef = useRef<DesktopViewAttachment | null>(null)
  const attachedViewRef = useRef<ViewSpec | null>(null)

  // Runs after every commit so a view that mounts or changes later still gets attached.
  useEffect(() => {
    const view = viewRef.current
    if (view !== attachedViewRef.current) {
      attachmentRef.current?.detach()
      attachedViewRef.current = view
      attachmentRef.current = view === null ? null : new DesktopViewAttachment(view)
    }
    attachmentRef.current?.update(options)
  })

  useEffect(() => {
    return () => {
      attachmentRef.current?.detach()
      attachmentRef.current = null
      attachedViewRef.current = null
    }
  }, [])

  return attachmentRef
}
