import { iOS } from 'nitro-core'
import type { View } from 'nitro-ui-renderer/hybrids'
import type { ControlSize } from './DesktopControlTypes'

export * from '#nitro/NativeDesktopSearchField'

@iOS({ language: 'swift', implementation: { className: 'HybridDesktopSearchField' } })
export declare class NativeDesktopSearchField extends View {
  public constructor()

  value: string
  placeholder?: string
  sendsWholeSearchString: boolean
  disabled: boolean
  controlSize: ControlSize
  tooltip?: string
  accessibilityLabel?: string

  setOnValueChange(listener?: (value: string) => void): void
  setOnSubmit(listener?: (value: string) => void): void
  setOnCancel(listener?: () => void): void
  focus(): boolean
}
