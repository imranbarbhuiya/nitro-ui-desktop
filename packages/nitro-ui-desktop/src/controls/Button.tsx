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
  DesktopButtonRole,
  DesktopButtonVariant,
} from '../specs/DesktopControlTypes'
import { NativeDesktopButton } from '../specs/NativeDesktopButton.nitro'

interface NativeDesktopButtonHostProps extends Omit<SharedViewProps, 'children'> {
  title: string
  symbolName: string | undefined
  variant: DesktopButtonVariant
  role: DesktopButtonRole
  pressed: boolean
  disabled: boolean
  controlSize: ControlSize
  tintColor: ColorValue | undefined
  tooltip: string | undefined
  accessibilityLabel: string | undefined
}

declare module 'nitro-ui-renderer' {
  interface ViewDefinitionMap {
    DesktopButton: { view: NativeDesktopButton; props: NativeDesktopButtonHostProps }
  }
}

const DesktopButtonHost = registerView('DesktopButton', () => new NativeDesktopButton(), {
  ...viewPropsSetters,
  title: (view, value) => { view.title = value },
  symbolName: (view, value) => { view.symbolName = value },
  variant: (view, value) => { view.variant = value },
  role: (view, value) => { view.role = value },
  pressed: (view, value) => { view.pressed = value },
  disabled: (view, value) => { view.disabled = value },
  controlSize: (view, value) => { view.controlSize = value },
  tintColor: (view, value) => { view.tintColor = value === undefined ? undefined : processColor(value) },
  tooltip: (view, value) => { view.tooltip = value },
  accessibilityLabel: (view, value) => { view.accessibilityLabel = value },
})

export interface ButtonProps extends Omit<SharedViewProps, 'children'> {
  title?: string
  /** macOS-only SF Symbol name (e.g. `'plus'`, `'sidebar.leading'`). */
  symbolName?: string
  /** Visual variant. `'glass'` uses AppKit's glass bezel on macOS 26+. Defaults to `'push'`. */
  variant?: DesktopButtonVariant
  /** `'normal'` push button or controlled `'toggle'` button. Defaults to `'normal'`. */
  role?: DesktopButtonRole
  /** Controlled toggle state when `role="toggle"`. Defaults to `false`. */
  pressed?: boolean
  disabled?: boolean
  size?: ControlSize
  tintColor?: ColorValue
  tooltip?: string
  accessibilityLabel?: string
  onPress?: () => void
  onPressedChange?: (pressed: boolean) => void
}

/** Native desktop button (`NSButton` on macOS). */
export function Button(props: ButtonProps) {
  const {
    title = '',
    symbolName,
    variant = 'push',
    role = 'normal',
    pressed = false,
    disabled = false,
    size = 'regular',
    tintColor,
    tooltip,
    accessibilityLabel,
    onPress,
    onPressedChange,
    ...viewProps
  } = props

  const latestProps = useRef(props)
  useLayoutEffect(() => {
    latestProps.current = props
  })

  const attachRef = useCallback((nativeView: NativeDesktopButton | null) => {
    if (nativeView === null) {
      return
    }
    nativeView.setOnPress(() => {
      latestProps.current.onPress?.()
    })
    nativeView.setOnPressedChange((nextPressed) => {
      latestProps.current.onPressedChange?.(nextPressed)
    })
    return () => {
      nativeView.setOnPress(undefined)
      nativeView.setOnPressedChange(undefined)
    }
  }, [])

  return (
    <DesktopButtonHost
      {...viewProps}
      ref={attachRef}
      title={title}
      symbolName={symbolName}
      variant={variant}
      role={role}
      pressed={pressed}
      disabled={disabled}
      controlSize={size}
      tintColor={tintColor}
      tooltip={tooltip}
      accessibilityLabel={accessibilityLabel}
    />
  )
}
