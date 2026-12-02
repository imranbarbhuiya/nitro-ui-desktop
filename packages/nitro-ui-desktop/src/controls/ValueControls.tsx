import { useCallback, useLayoutEffect, useRef } from 'react'
import {
  processColor,
  registerView,
  viewPropsSetters,
  type ColorValue,
  type SharedViewProps,
} from 'nitro-ui-renderer'
import type { ControlSize, ProgressVariant } from '../specs/DesktopControlTypes'
import { NativeDesktopProgressIndicator } from '../specs/NativeDesktopProgressIndicator.nitro'
import { NativeDesktopSlider } from '../specs/NativeDesktopSlider.nitro'
import { NativeDesktopStepper } from '../specs/NativeDesktopStepper.nitro'

interface NativeDesktopSliderHostProps extends SharedViewProps {
  value: number
  min: number
  max: number
  tickMarks: number
  allowsTickMarkValuesOnly: boolean
  continuous: boolean
  disabled: boolean
  controlSize: ControlSize
  tintColor: ColorValue | undefined
  tooltip: string | undefined
  accessibilityLabel: string | undefined
}

interface NativeDesktopStepperHostProps extends SharedViewProps {
  value: number
  min: number
  max: number
  step: number
  wraps: boolean
  autorepeat: boolean
  disabled: boolean
  controlSize: ControlSize
  tooltip: string | undefined
  accessibilityLabel: string | undefined
}

interface NativeDesktopProgressIndicatorHostProps extends SharedViewProps {
  variant: ProgressVariant
  indeterminate: boolean
  value: number
  min: number
  max: number
  controlSize: ControlSize
  tintColor: ColorValue | undefined
  tooltip: string | undefined
  accessibilityLabel: string | undefined
}

declare module 'nitro-ui-renderer' {
  interface ViewDefinitionMap {
    DesktopSlider: { view: NativeDesktopSlider; props: NativeDesktopSliderHostProps }
    DesktopStepper: { view: NativeDesktopStepper; props: NativeDesktopStepperHostProps }
    DesktopProgressIndicator: {
      view: NativeDesktopProgressIndicator
      props: NativeDesktopProgressIndicatorHostProps
    }
  }
}

// MARK: - Slider

const DesktopSliderHost = registerView('DesktopSlider', () => new NativeDesktopSlider(), {
  ...viewPropsSetters,
  value: (view, value) => { view.value = value },
  min: (view, value) => { view.min = value },
  max: (view, value) => { view.max = value },
  tickMarks: (view, value) => { view.tickMarks = value },
  allowsTickMarkValuesOnly: (view, value) => { view.allowsTickMarkValuesOnly = value },
  continuous: (view, value) => { view.continuous = value },
  disabled: (view, value) => { view.disabled = value },
  controlSize: (view, value) => { view.controlSize = value },
  tintColor: (view, value) => { view.tintColor = value === undefined ? undefined : processColor(value) },
  tooltip: (view, value) => { view.tooltip = value },
  accessibilityLabel: (view, value) => { view.accessibilityLabel = value },
})

export interface SliderProps extends SharedViewProps {
  value: number
  min?: number
  max?: number
  tickMarks?: number
  allowsTickMarkValuesOnly?: boolean
  continuous?: boolean
  disabled?: boolean
  size?: ControlSize
  tintColor?: ColorValue
  tooltip?: string
  accessibilityLabel?: string
  onValueChange?: (value: number) => void
}

/** Native desktop slider (`NSSlider` on macOS). */
export function Slider(props: SliderProps) {
  const {
    value,
    min = 0,
    max = 100,
    tickMarks = 0,
    allowsTickMarkValuesOnly = false,
    continuous = true,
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

  const attachRef = useCallback((nativeView: NativeDesktopSlider | null) => {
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
    <DesktopSliderHost
      {...viewProps}
      ref={attachRef}
      value={value}
      min={min}
      max={max}
      tickMarks={tickMarks}
      allowsTickMarkValuesOnly={allowsTickMarkValuesOnly}
      continuous={continuous}
      disabled={disabled}
      controlSize={size}
      tintColor={tintColor}
      tooltip={tooltip}
      accessibilityLabel={accessibilityLabel}
    />
  )
}

// MARK: - Stepper

const DesktopStepperHost = registerView('DesktopStepper', () => new NativeDesktopStepper(), {
  ...viewPropsSetters,
  value: (view, value) => { view.value = value },
  min: (view, value) => { view.min = value },
  max: (view, value) => { view.max = value },
  step: (view, value) => { view.step = value },
  wraps: (view, value) => { view.wraps = value },
  autorepeat: (view, value) => { view.autorepeat = value },
  disabled: (view, value) => { view.disabled = value },
  controlSize: (view, value) => { view.controlSize = value },
  tooltip: (view, value) => { view.tooltip = value },
  accessibilityLabel: (view, value) => { view.accessibilityLabel = value },
})

export interface StepperProps extends SharedViewProps {
  value: number
  min?: number
  max?: number
  step?: number
  wraps?: boolean
  autorepeat?: boolean
  disabled?: boolean
  size?: ControlSize
  tooltip?: string
  accessibilityLabel?: string
  onValueChange?: (value: number) => void
}

/** Native desktop stepper (`NSStepper` on macOS). */
export function Stepper(props: StepperProps) {
  const {
    value,
    min = 0,
    max = 100,
    step = 1,
    wraps = false,
    autorepeat = true,
    disabled = false,
    size = 'regular',
    tooltip,
    accessibilityLabel,
    onValueChange,
    ...viewProps
  } = props

  const latestProps = useRef(props)
  useLayoutEffect(() => {
    latestProps.current = props
  })

  const attachRef = useCallback((nativeView: NativeDesktopStepper | null) => {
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
    <DesktopStepperHost
      {...viewProps}
      ref={attachRef}
      value={value}
      min={min}
      max={max}
      step={step}
      wraps={wraps}
      autorepeat={autorepeat}
      disabled={disabled}
      controlSize={size}
      tooltip={tooltip}
      accessibilityLabel={accessibilityLabel}
    />
  )
}

// MARK: - ProgressIndicator

const DesktopProgressIndicatorHost = registerView(
  'DesktopProgressIndicator',
  () => new NativeDesktopProgressIndicator(),
  {
    ...viewPropsSetters,
    variant: (view, value) => { view.variant = value },
    indeterminate: (view, value) => { view.indeterminate = value },
    value: (view, value) => { view.value = value },
    min: (view, value) => { view.min = value },
    max: (view, value) => { view.max = value },
    controlSize: (view, value) => { view.controlSize = value },
    tintColor: (view, value) => { view.tintColor = value === undefined ? undefined : processColor(value) },
    tooltip: (view, value) => { view.tooltip = value },
    accessibilityLabel: (view, value) => { view.accessibilityLabel = value },
  },
)

export interface ProgressIndicatorProps extends SharedViewProps {
  variant?: ProgressVariant
  indeterminate?: boolean
  value?: number
  min?: number
  max?: number
  size?: ControlSize
  tintColor?: ColorValue
  tooltip?: string
  accessibilityLabel?: string
}

/** Native desktop progress indicator (`NSProgressIndicator` bar or spinner on macOS). */
export function ProgressIndicator(props: ProgressIndicatorProps) {
  const {
    variant = 'bar',
    indeterminate = false,
    value = 0,
    min = 0,
    max = 100,
    size = 'regular',
    tintColor,
    tooltip,
    accessibilityLabel,
    ...viewProps
  } = props

  return (
    <DesktopProgressIndicatorHost
      {...viewProps}
      variant={variant}
      indeterminate={indeterminate}
      value={value}
      min={min}
      max={max}
      controlSize={size}
      tintColor={tintColor}
      tooltip={tooltip}
      accessibilityLabel={accessibilityLabel}
    />
  )
}
