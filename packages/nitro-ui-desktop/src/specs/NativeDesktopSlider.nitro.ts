import { iOS } from 'nitro-core'
import type { View } from 'nitro-ui-renderer/hybrids'
import type { ControlSize } from './DesktopControlTypes'

export * from '#nitro/NativeDesktopSlider'

@iOS({ language: 'swift', implementation: { className: 'HybridDesktopSlider' } })
export declare class NativeDesktopSlider extends View {
  public constructor()

  value: number
  min: number
  max: number
  tickMarks: number
  allowsTickMarkValuesOnly: boolean
  continuous: boolean
  disabled: boolean
  controlSize: ControlSize
  tintColor?: number
  tooltip?: string
  accessibilityLabel?: string

  setOnValueChange(listener?: (value: number) => void): void
}
