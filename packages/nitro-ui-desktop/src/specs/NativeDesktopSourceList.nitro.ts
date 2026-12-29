import { iOS } from 'nitro-core'
import type { View } from 'nitro-ui-renderer/hybrids'
import type {
  ControlSize,
  SourceListContextMenuEvent,
  SourceListItem,
  SourceListReorderEvent,
} from './DesktopControlTypes'
import type { FlatMenuItem } from './DesktopTypes'

export * from '#nitro/NativeDesktopSourceList'

@iOS({ language: 'swift', implementation: { className: 'HybridDesktopSourceList' } })
export declare class NativeDesktopSourceList extends View {
  public constructor()

  items: SourceListItem[]
  selectedId?: string
  expandedIds: string[]
  reorderable: boolean
  contextMenuItems: FlatMenuItem[]
  disabled: boolean
  controlSize: ControlSize
  tintColor?: number
  tooltip?: string
  accessibilityLabel?: string

  setOnSelect(listener?: (id: string) => void): void
  setOnToggleExpand(listener?: (id: string, expanded: boolean) => void): void
  setOnReorder(listener?: (event: SourceListReorderEvent) => void): void
  setOnContextMenuAction(listener?: (event: SourceListContextMenuEvent) => void): void
}
