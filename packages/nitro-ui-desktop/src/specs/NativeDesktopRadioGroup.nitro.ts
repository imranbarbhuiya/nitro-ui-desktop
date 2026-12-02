import { iOS } from 'nitro-core'
import type { View } from 'nitro-ui-renderer/hybrids'
import type {
  ControlSize,
  RadioOption,
  RadioOrientation,
} from './DesktopControlTypes'

export * from '#nitro/NativeDesktopRadioGroup'

@iOS({ language: 'swift', implementation: { className: 'HybridDesktopRadioGroup' } })
export declare class NativeDesktopRadioGroup extends View {
  public constructor()

  options: RadioOption[]
  selectedId?: string
  orientation: RadioOrientation
  spacing: number
  disabled: boolean
  controlSize: ControlSize
  tintColor?: number
  tooltip?: string
  accessibilityLabel?: string

  setOnSelect(listener?: (id: string) => void): void
}
