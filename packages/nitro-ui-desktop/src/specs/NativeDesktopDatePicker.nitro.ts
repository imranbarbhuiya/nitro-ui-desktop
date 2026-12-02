import { iOS } from 'nitro-core'
import type { View } from 'nitro-ui-renderer/hybrids'
import type {
  ControlSize,
  DatePickerMode,
  DatePickerStyle,
} from './DesktopControlTypes'

export * from '#nitro/NativeDesktopDatePicker'

@iOS({ language: 'swift', implementation: { className: 'HybridDesktopDatePicker' } })
export declare class NativeDesktopDatePicker extends View {
  public constructor()

  timestampMs: number
  minTimestampMs?: number
  maxTimestampMs?: number
  mode: DatePickerMode
  pickerStyle: DatePickerStyle
  disabled: boolean
  controlSize: ControlSize
  tintColor?: number
  tooltip?: string
  accessibilityLabel?: string

  setOnValueChange(listener?: (timestampMs: number) => void): void
}
