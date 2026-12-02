import { iOS } from 'nitro-core'
import type { View } from 'nitro-ui-renderer/hybrids'
import type { ControlSize } from './DesktopControlTypes'

export * from '#nitro/NativeDesktopStepper'

@iOS({ language: 'swift', implementation: { className: 'HybridDesktopStepper' } })
export declare class NativeDesktopStepper extends View {
  public constructor()

  value: number
  min: number
  max: number
  step: number
  wraps: boolean
  autorepeat: boolean
  disabled: boolean
  controlSize: ControlSize
  tooltip?: string
  accessibilityLabel?: string

  setOnValueChange(listener?: (value: number) => void): void
}
