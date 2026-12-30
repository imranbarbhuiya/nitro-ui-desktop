import type { ControlSize } from '../specs/DesktopControlTypes'

interface NativeControl {
  disabled: boolean
  controlSize: ControlSize
  tooltip?: string
  accessibilityLabel?: string
}

/** The setters of the props every sized control has. */
export const controlPropsSetters: {
  [Name in keyof NativeControl]-?: (view: NativeControl, value: NativeControl[Name]) => void
} = {
  disabled: (view, value) => { view.disabled = value },
  controlSize: (view, value) => { view.controlSize = value },
  tooltip: (view, value) => { view.tooltip = value },
  accessibilityLabel: (view, value) => { view.accessibilityLabel = value },
}
