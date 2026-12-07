import { useCallback, useImperativeHandle, useLayoutEffect, useRef, type RefAttributes } from 'react'
import {
  processColor,
  registerView,
  viewPropsSetters,
  type ColorValue,
  type SharedViewProps,
} from 'nitro-ui-renderer'
import type {
  ColorWellStyle,
  ControlSize,
  DatePickerMode,
  DatePickerStyle,
  SelectOption,
} from '../specs/DesktopControlTypes'
import { NativeDesktopColorWell } from '../specs/NativeDesktopColorWell.nitro'
import { NativeDesktopComboBox } from '../specs/NativeDesktopComboBox.nitro'
import { NativeDesktopDatePicker } from '../specs/NativeDesktopDatePicker.nitro'
import { NativeDesktopPopUpButton } from '../specs/NativeDesktopPopUpButton.nitro'
import { NativeDesktopSearchField } from '../specs/NativeDesktopSearchField.nitro'

interface NativeDesktopPopUpButtonHostProps extends Omit<SharedViewProps, 'children'> {
  options: SelectOption[]
  selectedId: string | undefined
  placeholder: string | undefined
  pullsDown: boolean
  disabled: boolean
  controlSize: ControlSize
  tintColor: ColorValue | undefined
  tooltip: string | undefined
  accessibilityLabel: string | undefined
}

interface NativeDesktopComboBoxHostProps extends Omit<SharedViewProps, 'children'> {
  items: string[]
  value: string
  placeholder: string | undefined
  completes: boolean
  editable: boolean
  disabled: boolean
  controlSize: ControlSize
  tooltip: string | undefined
  accessibilityLabel: string | undefined
}

interface NativeDesktopSearchFieldHostProps extends Omit<SharedViewProps, 'children'> {
  value: string
  placeholder: string | undefined
  sendsWholeSearchString: boolean
  disabled: boolean
  controlSize: ControlSize
  tooltip: string | undefined
  accessibilityLabel: string | undefined
}

interface NativeDesktopDatePickerHostProps extends Omit<SharedViewProps, 'children'> {
  timestampMs: number
  minTimestampMs: number | undefined
  maxTimestampMs: number | undefined
  mode: DatePickerMode
  pickerStyle: DatePickerStyle
  disabled: boolean
  controlSize: ControlSize
  tintColor: ColorValue | undefined
  tooltip: string | undefined
  accessibilityLabel: string | undefined
}

interface NativeDesktopColorWellHostProps extends Omit<SharedViewProps, 'children'> {
  color: ColorValue
  supportsAlpha: boolean
  wellStyle: ColorWellStyle
  disabled: boolean
  controlSize: ControlSize
  tooltip: string | undefined
  accessibilityLabel: string | undefined
}

declare module 'nitro-ui-renderer' {
  interface ViewDefinitionMap {
    DesktopPopUpButton: { view: NativeDesktopPopUpButton; props: NativeDesktopPopUpButtonHostProps }
    DesktopComboBox: { view: NativeDesktopComboBox; props: NativeDesktopComboBoxHostProps }
    DesktopSearchField: { view: NativeDesktopSearchField; props: NativeDesktopSearchFieldHostProps }
    DesktopDatePicker: { view: NativeDesktopDatePicker; props: NativeDesktopDatePickerHostProps }
    DesktopColorWell: { view: NativeDesktopColorWell; props: NativeDesktopColorWellHostProps }
  }
}

// MARK: - PopUpButton

const DesktopPopUpButtonHost = registerView(
  'DesktopPopUpButton',
  () => new NativeDesktopPopUpButton(),
  {
    ...viewPropsSetters,
    options: (view, value) => { view.options = value },
    selectedId: (view, value) => { view.selectedId = value },
    placeholder: (view, value) => { view.placeholder = value },
    pullsDown: (view, value) => { view.pullsDown = value },
    disabled: (view, value) => { view.disabled = value },
    controlSize: (view, value) => { view.controlSize = value },
    tintColor: (view, value) => { view.tintColor = value === undefined ? undefined : processColor(value) },
    tooltip: (view, value) => { view.tooltip = value },
    accessibilityLabel: (view, value) => { view.accessibilityLabel = value },
  },
)

export interface PopUpButtonProps extends Omit<SharedViewProps, 'children'> {
  options: SelectOption[]
  selectedId?: string
  placeholder?: string
  pullsDown?: boolean
  disabled?: boolean
  size?: ControlSize
  tintColor?: ColorValue
  tooltip?: string
  accessibilityLabel?: string
  onSelect?: (id: string, index: number) => void
}

/** Native desktop pop-up / pull-down menu button (`NSPopUpButton` on macOS). */
export function PopUpButton(props: PopUpButtonProps) {
  const {
    options,
    selectedId,
    placeholder,
    pullsDown = false,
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

  const attachRef = useCallback((nativeView: NativeDesktopPopUpButton | null) => {
    if (nativeView === null) {
      return
    }
    nativeView.setOnSelect((id, index) => {
      latestProps.current.onSelect?.(id, index)
    })
    return () => {
      nativeView.setOnSelect(undefined)
    }
  }, [])

  return (
    <DesktopPopUpButtonHost
      {...viewProps}
      ref={attachRef}
      options={options}
      selectedId={selectedId}
      placeholder={placeholder}
      pullsDown={pullsDown}
      disabled={disabled}
      controlSize={size}
      tintColor={tintColor}
      tooltip={tooltip}
      accessibilityLabel={accessibilityLabel}
    />
  )
}

// MARK: - ComboBox

const DesktopComboBoxHost = registerView('DesktopComboBox', () => new NativeDesktopComboBox(), {
  ...viewPropsSetters,
  items: (view, value) => { view.items = value },
  value: (view, value) => { view.value = value },
  placeholder: (view, value) => { view.placeholder = value },
  completes: (view, value) => { view.completes = value },
  editable: (view, value) => { view.editable = value },
  disabled: (view, value) => { view.disabled = value },
  controlSize: (view, value) => { view.controlSize = value },
  tooltip: (view, value) => { view.tooltip = value },
  accessibilityLabel: (view, value) => { view.accessibilityLabel = value },
})

export interface ComboBoxProps extends Omit<SharedViewProps, 'children'> {
  items: string[]
  value: string
  placeholder?: string
  completes?: boolean
  editable?: boolean
  disabled?: boolean
  size?: ControlSize
  tooltip?: string
  accessibilityLabel?: string
  onValueChange?: (value: string) => void
  onSubmit?: (value: string) => void
}

/** Native desktop combo box (`NSComboBox` on macOS). */
export function ComboBox(props: ComboBoxProps) {
  const {
    items,
    value,
    placeholder,
    completes = true,
    editable = true,
    disabled = false,
    size = 'regular',
    tooltip,
    accessibilityLabel,
    onValueChange,
    onSubmit,
    ...viewProps
  } = props

  const latestProps = useRef(props)
  useLayoutEffect(() => {
    latestProps.current = props
  })

  const attachRef = useCallback((nativeView: NativeDesktopComboBox | null) => {
    if (nativeView === null) {
      return
    }
    nativeView.setOnValueChange((nextValue) => {
      latestProps.current.onValueChange?.(nextValue)
    })
    nativeView.setOnSubmit((submitted) => {
      latestProps.current.onSubmit?.(submitted)
    })
    return () => {
      nativeView.setOnValueChange(undefined)
      nativeView.setOnSubmit(undefined)
    }
  }, [])

  return (
    <DesktopComboBoxHost
      {...viewProps}
      ref={attachRef}
      items={items}
      value={value}
      placeholder={placeholder}
      completes={completes}
      editable={editable}
      disabled={disabled}
      controlSize={size}
      tooltip={tooltip}
      accessibilityLabel={accessibilityLabel}
    />
  )
}

// MARK: - SearchField

const DesktopSearchFieldHost = registerView(
  'DesktopSearchField',
  () => new NativeDesktopSearchField(),
  {
    ...viewPropsSetters,
    value: (view, value) => { view.value = value },
    placeholder: (view, value) => { view.placeholder = value },
    sendsWholeSearchString: (view, value) => { view.sendsWholeSearchString = value },
    disabled: (view, value) => { view.disabled = value },
    controlSize: (view, value) => { view.controlSize = value },
    tooltip: (view, value) => { view.tooltip = value },
    accessibilityLabel: (view, value) => { view.accessibilityLabel = value },
  },
)

/** Imperative handle exposed through a `SearchField` ref. */
export interface SearchFieldHandle {
  /** Makes the field first responder. Returns `false` when it is not in a window or refuses focus. */
  focus(): boolean
}

export interface SearchFieldProps extends Omit<SharedViewProps, 'children'>, RefAttributes<SearchFieldHandle> {
  value: string
  placeholder?: string
  sendsWholeSearchString?: boolean
  disabled?: boolean
  size?: ControlSize
  tooltip?: string
  accessibilityLabel?: string
  onValueChange?: (value: string) => void
  onSubmit?: (value: string) => void
  onCancel?: () => void
}

/** Native desktop search field (`NSSearchField` on macOS). */
export function SearchField(props: SearchFieldProps) {
  const {
    value,
    placeholder,
    sendsWholeSearchString = false,
    disabled = false,
    size = 'regular',
    tooltip,
    accessibilityLabel,
    onValueChange,
    onSubmit,
    onCancel,
    ref,
    ...viewProps
  } = props

  const latestProps = useRef(props)
  useLayoutEffect(() => {
    latestProps.current = props
  })

  const nativeRef = useRef<NativeDesktopSearchField | null>(null)
  useImperativeHandle(ref, () => ({
    focus: () => nativeRef.current?.focus() ?? false,
  }), [])

  const attachRef = useCallback((nativeView: NativeDesktopSearchField | null) => {
    nativeRef.current = nativeView
    if (nativeView === null) {
      return
    }
    nativeView.setOnValueChange((nextValue) => {
      latestProps.current.onValueChange?.(nextValue)
    })
    nativeView.setOnSubmit((submitted) => {
      latestProps.current.onSubmit?.(submitted)
    })
    nativeView.setOnCancel(() => {
      latestProps.current.onCancel?.()
    })
    return () => {
      nativeRef.current = null
      nativeView.setOnValueChange(undefined)
      nativeView.setOnSubmit(undefined)
      nativeView.setOnCancel(undefined)
    }
  }, [])

  return (
    <DesktopSearchFieldHost
      {...viewProps}
      ref={attachRef}
      value={value}
      placeholder={placeholder}
      sendsWholeSearchString={sendsWholeSearchString}
      disabled={disabled}
      controlSize={size}
      tooltip={tooltip}
      accessibilityLabel={accessibilityLabel}
    />
  )
}

// MARK: - DatePicker

const DesktopDatePickerHost = registerView(
  'DesktopDatePicker',
  () => new NativeDesktopDatePicker(),
  {
    ...viewPropsSetters,
    timestampMs: (view, value) => { view.timestampMs = value },
    minTimestampMs: (view, value) => { view.minTimestampMs = value },
    maxTimestampMs: (view, value) => { view.maxTimestampMs = value },
    mode: (view, value) => { view.mode = value },
    pickerStyle: (view, value) => { view.pickerStyle = value },
    disabled: (view, value) => { view.disabled = value },
    controlSize: (view, value) => { view.controlSize = value },
    tintColor: (view, value) => { view.tintColor = value === undefined ? undefined : processColor(value) },
    tooltip: (view, value) => { view.tooltip = value },
    accessibilityLabel: (view, value) => { view.accessibilityLabel = value },
  },
)

export interface DatePickerProps extends Omit<SharedViewProps, 'children'> {
  /** Controlled date/time value as Unix epoch milliseconds. */
  timestampMs: number
  minTimestampMs?: number
  maxTimestampMs?: number
  mode?: DatePickerMode
  pickerStyle?: DatePickerStyle
  disabled?: boolean
  size?: ControlSize
  tintColor?: ColorValue
  tooltip?: string
  accessibilityLabel?: string
  onValueChange?: (timestampMs: number) => void
}

/** Native desktop date/time picker (`NSDatePicker` on macOS). */
export function DatePicker(props: DatePickerProps) {
  const {
    timestampMs,
    minTimestampMs,
    maxTimestampMs,
    mode = 'date',
    pickerStyle = 'field',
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

  const attachRef = useCallback((nativeView: NativeDesktopDatePicker | null) => {
    if (nativeView === null) {
      return
    }
    nativeView.setOnValueChange((nextMs) => {
      latestProps.current.onValueChange?.(nextMs)
    })
    return () => {
      nativeView.setOnValueChange(undefined)
    }
  }, [])

  return (
    <DesktopDatePickerHost
      {...viewProps}
      ref={attachRef}
      timestampMs={timestampMs}
      minTimestampMs={minTimestampMs}
      maxTimestampMs={maxTimestampMs}
      mode={mode}
      pickerStyle={pickerStyle}
      disabled={disabled}
      controlSize={size}
      tintColor={tintColor}
      tooltip={tooltip}
      accessibilityLabel={accessibilityLabel}
    />
  )
}

// MARK: - ColorWell

const DesktopColorWellHost = registerView(
  'DesktopColorWell',
  () => new NativeDesktopColorWell(),
  {
    ...viewPropsSetters,
    color: (view, value) => { view.color = processColor(value) },
    supportsAlpha: (view, value) => { view.supportsAlpha = value },
    wellStyle: (view, value) => { view.wellStyle = value },
    disabled: (view, value) => { view.disabled = value },
    controlSize: (view, value) => { view.controlSize = value },
    tooltip: (view, value) => { view.tooltip = value },
    accessibilityLabel: (view, value) => { view.accessibilityLabel = value },
  },
)

export interface ColorWellProps extends Omit<SharedViewProps, 'children'> {
  /** Controlled color value (`ColorValue`). */
  color: ColorValue
  supportsAlpha?: boolean
  wellStyle?: ColorWellStyle
  disabled?: boolean
  size?: ControlSize
  tooltip?: string
  accessibilityLabel?: string
  /** Called with the packed unsigned 32-bit `0xRRGGBBAA` color integer and `#RRGGBBAA` hex string. */
  onColorChange?: (rgba: number, hex: string) => void
}

function rgbaToHex(rgba: number): string {
  const unsigned = rgba >>> 0
  return `#${unsigned.toString(16).padStart(8, '0')}`
}

/** Native desktop color picker well (`NSColorWell` on macOS). */
export function ColorWell(props: ColorWellProps) {
  const {
    color,
    supportsAlpha = true,
    wellStyle = 'minimal',
    disabled = false,
    size = 'regular',
    tooltip,
    accessibilityLabel,
    onColorChange,
    ...viewProps
  } = props

  const latestProps = useRef(props)
  useLayoutEffect(() => {
    latestProps.current = props
  })

  const attachRef = useCallback((nativeView: NativeDesktopColorWell | null) => {
    if (nativeView === null) {
      return
    }
    nativeView.setOnColorChange((rgba) => {
      latestProps.current.onColorChange?.(rgba, rgbaToHex(rgba))
    })
    return () => {
      nativeView.setOnColorChange(undefined)
    }
  }, [])

  return (
    <DesktopColorWellHost
      {...viewProps}
      ref={attachRef}
      color={color}
      supportsAlpha={supportsAlpha}
      wellStyle={wellStyle}
      disabled={disabled}
      controlSize={size}
      tooltip={tooltip}
      accessibilityLabel={accessibilityLabel}
    />
  )
}
