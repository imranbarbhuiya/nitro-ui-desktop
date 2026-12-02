import { iOS } from 'nitro-core'
import type { View } from 'nitro-ui-renderer/hybrids'
import type { ControlSize, SelectOption } from './DesktopControlTypes'

export * from '#nitro/NativeDesktopPopUpButton'

@iOS({ language: 'swift', implementation: { className: 'HybridDesktopPopUpButton' } })
export declare class NativeDesktopPopUpButton extends View {
  public constructor()

  options: SelectOption[]
  selectedId?: string
  placeholder?: string
  pullsDown: boolean
  disabled: boolean
  controlSize: ControlSize
  tintColor?: number
  tooltip?: string
  accessibilityLabel?: string

  setOnSelect(listener?: (id: string, index: number) => void): void
}
