import { iOS } from 'nitro-core'
import type { View } from 'nitro-ui-renderer/hybrids'
import type { ControlSize } from './DesktopControlTypes'

export * from '#nitro/NativeDesktopCheckbox'

@iOS({ language: 'swift', implementation: { className: 'HybridDesktopCheckbox' } })
export declare class NativeDesktopCheckbox extends View {
  public constructor()

  label: string
  checked: boolean
  mixed: boolean
  disabled: boolean
  controlSize: ControlSize
  tintColor?: number
  tooltip?: string
  accessibilityLabel?: string

  setOnChange(listener?: (checked: boolean) => void): void
}
