import { iOS } from 'nitro-core'
import type { View } from 'nitro-ui-renderer/hybrids'
import type {
  ControlSize,
  DesktopButtonRole,
  DesktopButtonVariant,
} from './DesktopControlTypes'

export * from '#nitro/NativeDesktopButton'

@iOS({ language: 'swift', implementation: { className: 'HybridDesktopButton' } })
export declare class NativeDesktopButton extends View {
  public constructor()

  title: string
  /** macOS-only SF Symbol name. */
  symbolName?: string
  variant: DesktopButtonVariant
  role: DesktopButtonRole
  pressed: boolean
  disabled: boolean
  controlSize: ControlSize
  tintColor?: number
  tooltip?: string
  accessibilityLabel?: string

  setOnPress(listener?: () => void): void
  setOnPressedChange(listener?: (pressed: boolean) => void): void
}
