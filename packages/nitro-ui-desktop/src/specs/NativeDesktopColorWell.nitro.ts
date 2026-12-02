import { iOS } from 'nitro-core'
import type { View } from 'nitro-ui-renderer/hybrids'
import type { ColorWellStyle, ControlSize } from './DesktopControlTypes'

export * from '#nitro/NativeDesktopColorWell'

@iOS({ language: 'swift', implementation: { className: 'HybridDesktopColorWell' } })
export declare class NativeDesktopColorWell extends View {
  public constructor()

  color: number
  supportsAlpha: boolean
  wellStyle: ColorWellStyle
  disabled: boolean
  controlSize: ControlSize
  tooltip?: string
  accessibilityLabel?: string

  setOnColorChange(listener?: (rgba: number) => void): void
}
