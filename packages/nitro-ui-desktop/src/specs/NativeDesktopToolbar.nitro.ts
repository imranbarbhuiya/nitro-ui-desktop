import { iOS } from 'nitro-core'
import type { View } from 'nitro-ui-renderer/hybrids'
import type {
  ToolbarDisplayMode,
  ToolbarItemConfig,
  ToolbarStyle,
} from './DesktopControlTypes'

export * from '#nitro/NativeDesktopToolbar'

@iOS({ language: 'swift', implementation: { className: 'HybridDesktopToolbar' } })
export declare class NativeDesktopToolbar extends View {
  public constructor()

  title?: string
  subtitle?: string
  toolbarStyle: ToolbarStyle
  displayMode: ToolbarDisplayMode
  showsBaselineSeparator: boolean
  items: ToolbarItemConfig[]

  setOnItemPress(listener?: (itemId: string) => void): void
  setOnSegmentSelect(listener?: (itemId: string, index: number, segmentId: string) => void): void
  setOnSearchChange(listener?: (itemId: string, text: string) => void): void
  setOnSearchSubmit(listener?: (itemId: string, text: string) => void): void
  setOnMenuSelect(listener?: (itemId: string, menuItemId: string) => void): void
  setOnSidebarToggle(listener?: () => void): void
}
