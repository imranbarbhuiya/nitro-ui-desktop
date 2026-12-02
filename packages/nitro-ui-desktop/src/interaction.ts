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
    this.nativeAttachment.cursor = value
  }

  get tooltip(): string | undefined {
    return this.nativeAttachment.tooltip
  }

  set tooltip(value: string | undefined) {
    this.nativeAttachment.tooltip = value
  }

  get focusable(): boolean {
    return this.nativeAttachment.focusable
  }

  set focusable(value: boolean) {
    this.nativeAttachment.focusable = value
  }

  get showsFocusRing(): boolean {
    return this.nativeAttachment.showsFocusRing
  }

  set showsFocusRing(value: boolean) {
    this.nativeAttachment.showsFocusRing = value
  }

  get isFocused(): boolean {
    return this.nativeAttachment.isFocused
  }

  get acceptsDrop(): boolean {
    return this.nativeAttachment.acceptsDrop
  }

  set acceptsDrop(value: boolean) {
    this.nativeAttachment.acceptsDrop = value
  }

  focus(): boolean {
    return this.nativeAttachment.focus()
  }

  blur(): boolean {
    return this.nativeAttachment.blur()
  }

  update(options: DesktopInteractionOptions): void {
    this.nativeAttachment.cursor = options.cursor ?? 'default'
    this.nativeAttachment.tooltip = options.tooltip
    this.nativeAttachment.focusable = options.focusable ?? false
    this.nativeAttachment.showsFocusRing = options.showsFocusRing ?? true
    this.nativeAttachment.acceptsDrop = options.acceptsDrop ?? false
    this.nativeAttachment.setDragSource(options.dragSource)
    this.nativeAttachment.setOnHoverChange(options.onHoverChange)
    this.nativeAttachment.setOnPointerMove(options.onPointerMove)
    this.nativeAttachment.setOnSecondaryClick(options.onSecondaryClick)
    this.nativeAttachment.setOnMiddleClick(options.onMiddleClick)
    this.nativeAttachment.setOnFocusChange(options.onFocusChange)
    this.nativeAttachment.setOnKeyDown(options.onKeyDown)
    this.nativeAttachment.setOnKeyUp(options.onKeyUp)
    this.nativeAttachment.setOnDragHoverChange(options.onDragHoverChange)
    this.nativeAttachment.setOnDrop(options.onDrop)
    this.nativeAttachment.setOnDragStart(options.onDragStart)
    this.nativeAttachment.setOnDragEnd(options.onDragEnd)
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
  const latestOptionsRef = useRef<DesktopInteractionOptions>(options)
  latestOptionsRef.current = options

  useEffect(() => {
    const view = viewRef.current
    if (view === null) {
      return
    }
    const attachment = new DesktopViewAttachment(view, latestOptionsRef.current)
    attachmentRef.current = attachment
    return () => {
      attachment.detach()
      attachmentRef.current = null
    }
  }, [viewRef])

  useEffect(() => {
    attachmentRef.current?.update(options)
  }, [options])

  return attachmentRef
}
