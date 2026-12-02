import { iOS } from 'nitro-core'
import type { View } from 'nitro-ui-renderer/hybrids'
import type { ControlSize } from './DesktopControlTypes'

export * from '#nitro/NativeDesktopSwitch'

@iOS({ language: 'swift', implementation: { className: 'HybridDesktopSwitch' } })
export declare class NativeDesktopSwitch extends View {
  public constructor()

  value: boolean
  disabled: boolean
  controlSize: ControlSize
  tintColor?: number
  tooltip?: string
  accessibilityLabel?: string

  setOnValueChange(listener?: (value: boolean) => void): void
}
