import { iOS } from 'nitro-core'
import type { View } from 'nitro-ui-renderer/hybrids'
import type { ControlSize } from './DesktopControlTypes'

export * from '#nitro/NativeDesktopComboBox'

@iOS({ language: 'swift', implementation: { className: 'HybridDesktopComboBox' } })
export declare class NativeDesktopComboBox extends View {
  public constructor()

  items: string[]
  value: string
  placeholder?: string
  completes: boolean
  editable: boolean
  disabled: boolean
  controlSize: ControlSize
  tooltip?: string
  accessibilityLabel?: string

  setOnValueChange(listener?: (value: string) => void): void
  setOnSubmit(listener?: (value: string) => void): void
}
