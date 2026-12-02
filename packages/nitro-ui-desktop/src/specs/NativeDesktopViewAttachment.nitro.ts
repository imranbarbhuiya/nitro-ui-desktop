import { iOS, type HybridObject } from 'nitro-core'
import type { View } from 'nitro-ui-renderer/hybrids'
import type {
  CursorStyle,
  DesktopKeyEvent,
  DesktopPointerEvent,
  DragDropPayload,
  DropEvent,
} from './DesktopTypes'

export * from '#nitro/NativeDesktopViewAttachment'

@iOS({ language: 'swift', implementation: { className: 'HybridDesktopViewAttachment' } })
export declare class NativeDesktopViewAttachment extends HybridObject {
  public constructor(view: View)

  cursor: CursorStyle
  tooltip?: string
  focusable: boolean
  showsFocusRing: boolean
  readonly isFocused: boolean
  acceptsDrop: boolean

  focus(): boolean
  blur(): boolean

  setOnHoverChange(listener?: (hovered: boolean, x: number, y: number) => void): void
  setOnPointerMove(listener?: (x: number, y: number) => void): void
  setOnSecondaryClick(listener?: (event: DesktopPointerEvent) => void): void
  setOnMiddleClick(listener?: (event: DesktopPointerEvent) => void): void
  setOnFocusChange(listener?: (focused: boolean) => void): void
  setOnKeyDown(listener?: (event: DesktopKeyEvent) => boolean): void
  setOnKeyUp(listener?: (event: DesktopKeyEvent) => void): void
  setOnDragHoverChange(listener?: (draggingOver: boolean) => void): void
  setOnDrop(listener?: (event: DropEvent) => void): void
  setDragSource(payload?: DragDropPayload): void
  setOnDragStart(listener?: () => void): void
  setOnDragEnd(listener?: (succeeded: boolean) => void): void
  detach(): void
}
