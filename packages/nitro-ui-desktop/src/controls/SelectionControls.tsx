import { useCallback, useLayoutEffect, useRef } from 'react'
import {
  processColor,
  registerView,
  viewPropsSetters,
  type ColorValue,
  type SharedViewProps,
} from 'nitro-ui-renderer'
import type {
  ControlSize,
  RadioOption,
  RadioOrientation,
} from '../specs/DesktopControlTypes'
import { NativeDesktopCheckbox } from '../specs/NativeDesktopCheckbox.nitro'
import { NativeDesktopRadioGroup } from '../specs/NativeDesktopRadioGroup.nitro'
import { NativeDesktopSwitch } from '../specs/NativeDesktopSwitch.nitro'

// MARK: - Switch

interface NativeDesktopSwitchHostProps extends SharedViewProps {
  value: boolean
  disabled: boolean
  controlSize: ControlSize
  tintColor: ColorValue | undefined
  tooltip: string | undefined
  accessibilityLabel: string | undefined
}

interface NativeDesktopCheckboxHostProps extends SharedViewProps {
  label: string
  checked: boolean
  mixed: boolean
  disabled: boolean
  controlSize: ControlSize
  tintColor: ColorValue | undefined
  tooltip: string | undefined
  accessibilityLabel: string | undefined
}

interface NativeDesktopRadioGroupHostProps extends SharedViewProps {
  options: RadioOption[]
  selectedId: string | undefined
  orientation: RadioOrientation
  spacing: number
  disabled: boolean
  controlSize: ControlSize
  tintColor: ColorValue | undefined
  tooltip: string | undefined
  accessibilityLabel: string | undefined
}

declare module 'nitro-ui-renderer' {
  interface ViewDefinitionMap {
    DesktopSwitch: { view: NativeDesktopSwitch; props: NativeDesktopSwitchHostProps }
    DesktopCheckbox: { view: NativeDesktopCheckbox; props: NativeDesktopCheckboxHostProps }
    DesktopRadioGroup: { view: NativeDesktopRadioGroup; props: NativeDesktopRadioGroupHostProps }
  }
}

const DesktopSwitchHost = registerView('DesktopSwitch', () => new NativeDesktopSwitch(), {
  ...viewPropsSetters,
  value: (view, value) => { view.value = value },
  disabled: (view, value) => { view.disabled = value },
  controlSize: (view, value) => { view.controlSize = value },
  tintColor: (view, value) => { view.tintColor = value === undefined ? undefined : processColor(value) },
  tooltip: (view, value) => { view.tooltip = value },
  accessibilityLabel: (view, value) => { view.accessibilityLabel = value },
})

export interface SwitchProps extends SharedViewProps {
  value: boolean
  disabled?: boolean
  size?: ControlSize
  tintColor?: ColorValue
  tooltip?: string
  accessibilityLabel?: string
  onValueChange?: (value: boolean) => void
}

/** Native desktop toggle switch (`NSSwitch` on macOS). */
export function Switch(props: SwitchProps) {
  const {
    value,
    disabled = false,
    size = 'regular',
    tintColor,
    tooltip,
    accessibilityLabel,
    onValueChange,
    ...viewProps
  } = props

  const latestProps = useRef(props)
  useLayoutEffect(() => {
    latestProps.current = props
  })

  const attachRef = useCallback((nativeView: NativeDesktopSwitch | null) => {
    if (nativeView === null) {
      return
    }
    nativeView.setOnValueChange((nextValue) => {
      latestProps.current.onValueChange?.(nextValue)
    })
    return () => {
      nativeView.setOnValueChange(undefined)
    }
  }, [])

  return (
    <DesktopSwitchHost
      {...viewProps}
      ref={attachRef}
      value={value}
      disabled={disabled}
      controlSize={size}
      tintColor={tintColor}
      tooltip={tooltip}
      accessibilityLabel={accessibilityLabel}
    />
  )
}

// MARK: - Checkbox

const DesktopCheckboxHost = registerView('DesktopCheckbox', () => new NativeDesktopCheckbox(), {
  ...viewPropsSetters,
  label: (view, value) => { view.label = value },
  checked: (view, value) => { view.checked = value },
  mixed: (view, value) => { view.mixed = value },
  disabled: (view, value) => { view.disabled = value },
  controlSize: (view, value) => { view.controlSize = value },
  tintColor: (view, value) => { view.tintColor = value === undefined ? undefined : processColor(value) },
  tooltip: (view, value) => { view.tooltip = value },
  accessibilityLabel: (view, value) => { view.accessibilityLabel = value },
})

export interface CheckboxProps extends SharedViewProps {
  label: string
  checked: boolean
  mixed?: boolean
  disabled?: boolean
  size?: ControlSize
  tintColor?: ColorValue
  tooltip?: string
  accessibilityLabel?: string
  onChange?: (checked: boolean) => void
}

/** Native desktop checkbox (`NSButton(checkboxWithTitle:)` on macOS). */
export function Checkbox(props: CheckboxProps) {
  const {
    label,
    checked,
    mixed = false,
    disabled = false,
    size = 'regular',
    tintColor,
    tooltip,
    accessibilityLabel,
    onChange,
    ...viewProps
  } = props

  const latestProps = useRef(props)
  useLayoutEffect(() => {
    latestProps.current = props
  })

  const attachRef = useCallback((nativeView: NativeDesktopCheckbox | null) => {
    if (nativeView === null) {
      return
    }
    nativeView.setOnChange((nextChecked) => {
      latestProps.current.onChange?.(nextChecked)
    })
    return () => {
      nativeView.setOnChange(undefined)
    }
  }, [])

  return (
    <DesktopCheckboxHost
      {...viewProps}
      ref={attachRef}
      label={label}
      checked={checked}
      mixed={mixed}
      disabled={disabled}
      controlSize={size}
      tintColor={tintColor}
      tooltip={tooltip}
      accessibilityLabel={accessibilityLabel}
    />
  )
}

// MARK: - RadioGroup

const DesktopRadioGroupHost = registerView('DesktopRadioGroup', () => new NativeDesktopRadioGroup(), {
  ...viewPropsSetters,
  options: (view, value) => { view.options = value },
  selectedId: (view, value) => { view.selectedId = value },
  orientation: (view, value) => { view.orientation = value },
  spacing: (view, value) => { view.spacing = value },
  disabled: (view, value) => { view.disabled = value },
  controlSize: (view, value) => { view.controlSize = value },
  tintColor: (view, value) => { view.tintColor = value === undefined ? undefined : processColor(value) },
  tooltip: (view, value) => { view.tooltip = value },
  accessibilityLabel: (view, value) => { view.accessibilityLabel = value },
})

export interface RadioGroupProps extends SharedViewProps {
  options: RadioOption[]
  selectedId?: string
  orientation?: RadioOrientation
  spacing?: number
  disabled?: boolean
  size?: ControlSize
  tintColor?: ColorValue
  tooltip?: string
  accessibilityLabel?: string
  onSelect?: (id: string) => void
}

/** Native desktop radio button group (`NSButton(radioButtonWithTitle:)` on macOS). */
export function RadioGroup(props: RadioGroupProps) {
  const {
    options,
    selectedId,
    orientation = 'vertical',
    spacing = 6,
    disabled = false,
    size = 'regular',
    tintColor,
    tooltip,
    accessibilityLabel,
    onSelect,
    ...viewProps
  } = props

  const latestProps = useRef(props)
  useLayoutEffect(() => {
    latestProps.current = props
  })

  const attachRef = useCallback((nativeView: NativeDesktopRadioGroup | null) => {
    if (nativeView === null) {
      return
    }
    nativeView.setOnSelect((id) => {
      latestProps.current.onSelect?.(id)
    })
    return () => {
      nativeView.setOnSelect(undefined)
    }
  }, [])

  return (
    <DesktopRadioGroupHost
      {...viewProps}
      ref={attachRef}
      options={options}
      selectedId={selectedId}
      orientation={orientation}
      spacing={spacing}
      disabled={disabled}
      controlSize={size}
      tintColor={tintColor}
      tooltip={tooltip}
      accessibilityLabel={accessibilityLabel}
    />
  )
}
