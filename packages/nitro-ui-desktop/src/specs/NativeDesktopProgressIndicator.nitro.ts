import { iOS } from 'nitro-core'
import type { View } from 'nitro-ui-renderer/hybrids'
import type { ControlSize, ProgressVariant } from './DesktopControlTypes'

export * from '#nitro/NativeDesktopProgressIndicator'

@iOS({ language: 'swift', implementation: { className: 'HybridDesktopProgressIndicator' } })
export declare class NativeDesktopProgressIndicator extends View {
  public constructor()

  variant: ProgressVariant
  indeterminate: boolean
  value: number
  min: number
  max: number
  controlSize: ControlSize
  tintColor?: number
  tooltip?: string
  accessibilityLabel?: string

}
