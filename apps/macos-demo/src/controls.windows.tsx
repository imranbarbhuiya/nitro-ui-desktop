import { useMemo, useRef, useState, type ReactNode } from 'react'
import {
  DesktopMenu,
  useDesktopInteraction,
  type ButtonProps as NativeButtonProps,
  type DesktopInteractionOptions,
  type PopUpButtonProps as NativePopUpButtonProps,
  type ProgressIndicatorProps as NativeProgressIndicatorProps,
  type SegmentedControlProps as NativeSegmentedControlProps,
  type SliderProps as NativeSliderProps,
  type SwitchProps as NativeSwitchProps,
} from 'nitro-ui-desktop'
import {
  GestureRecognizerState,
  PanGestureRecognizer,
  TapGestureRecognizer,
  Text,
  useColorScheme,
  useViewSize,
  View,
  type ViewRef,
} from 'nitro-ui-renderer'
import { getDemoTheme } from './theme'

export type { SegmentedSegment, SelectOption } from 'nitro-ui-desktop'

/**
 * The controls the shared screens use, drawn with NitroUI views: nitro-ui-desktop's own are AppKit controls, which
 * don't exist on Windows. Each takes the part of the native control's props that this app passes.
 */

function useControlTheme() {
  return getDemoTheme(useColorScheme())
}

/** A tap recognizer that always calls the latest `onTap`, so a render doesn't replace it under a press. */
function useTap(onTap: () => void) {
  const latest = useRef(onTap)
  latest.current = onTap
  return useMemo(() => {
    const tap = new TapGestureRecognizer()
    tap.onTap = () => {
      latest.current()
    }
    return [tap]
  }, [])
}

/** Hover, keyboard focus, and Enter or Space for a view that acts as a button. */
export function usePress(onPress: () => void, disabled = false, tooltip?: string) {
  const ref = useRef<ViewRef | null>(null)
  const [hovered, setHovered] = useState(false)
  // As in other Windows apps, a click doesn't leave a focus ring behind: only the keyboard shows one.
  const [clicked, setClicked] = useState(false)
  const press = () => {
    if (!disabled) {
      onPress()
    }
  }
  const options: DesktopInteractionOptions = {
    focusable: !disabled,
    showsFocusRing: !hovered && !clicked,
    tooltip: tooltip,
    onHoverChange: setHovered,
    onFocusChange: (focused) => {
      if (!focused) {
        setClicked(false)
      }
    },
    onKeyDown: (event) => {
      setClicked(false)
      if (event.key !== '\r' && event.key !== ' ') {
        return false
      }
      if (!event.isRepeat) {
        press()
      }
      return true
    },
  }
  useDesktopInteraction(ref, options)
  const gestures = useTap(() => {
    setClicked(true)
    press()
  })
  return { ref: ref, hovered: hovered && !disabled, gestures: gestures }
}

type ButtonProps = Pick<
  NativeButtonProps,
  'title' | 'symbolName' | 'variant' | 'size' | 'disabled' | 'tooltip' | 'onPress'
>

export function Button({ title = '', variant, size, disabled = false, tooltip, onPress }: ButtonProps) {
  const theme = useControlTheme()
  const { ref, hovered, gestures } = usePress(() => onPress?.(), disabled, tooltip)
  const primary = variant === 'default'
  const small = size === 'small'
  const background = primary
    ? hovered ? theme.accentHover : theme.accent
    : hovered ? theme.subtleBg : theme.cardElevatedBg
  return (
    <View
      ref={ref}
      gestureRecognizers={gestures}
      style={{
        background: background,
        borderColor: primary ? theme.accentPressed : theme.inputBorder,
        cornerRadius: 5,
        opacity: disabled ? 0.45 : 1,
      }}
      layout={{
        paddingVertical: small ? 3 : 5,
        paddingHorizontal: small ? 9 : 12,
        borderWidth: 1,
        alignItems: 'center',
        justifyContent: 'center',
        flexShrink: 0,
      }}
    >
      <Text fontSize={small ? 12 : 13} color={primary ? theme.accentText : theme.textPrimary} numberOfLines={1}>
        {title}
      </Text>
    </View>
  )
}

function Segment({ label, selected, onPress }: { label: string; selected: boolean; onPress: () => void }) {
  const theme = useControlTheme()
  const { ref, hovered, gestures } = usePress(onPress)
  return (
    <View
      ref={ref}
      gestureRecognizers={gestures}
      style={{ background: selected ? theme.accent : hovered ? theme.hoverBg : '#00000000', cornerRadius: 4 }}
      layout={{ flexGrow: 1, paddingVertical: 4, paddingHorizontal: 11, alignItems: 'center' }}
    >
      <Text fontSize={12} color={selected ? theme.accentText : theme.textPrimary} numberOfLines={1}>
        {label}
      </Text>
    </View>
  )
}

type SegmentedControlProps = Pick<NativeSegmentedControlProps, 'segments' | 'selectedIndex' | 'onSelect' | 'layout'>

export function SegmentedControl({ segments, selectedIndex = -1, onSelect, layout }: SegmentedControlProps) {
  const theme = useControlTheme()
  return (
    <View
      style={{ background: theme.subtleBg, borderColor: theme.cardBorder, cornerRadius: 6 }}
      layout={{ flexDirection: 'row', gap: 2, padding: 2, borderWidth: 1, ...layout }}
    >
      {segments.map((segment, index) => (
        <Segment
          key={segment.id}
          label={segment.label ?? ''}
          selected={index === selectedIndex}
          onPress={() => onSelect?.(index, segment.id)}
        />
      ))}
    </View>
  )
}

type SwitchProps = Pick<NativeSwitchProps, 'value' | 'onValueChange'>

export function Switch({ value, onValueChange }: SwitchProps) {
  const theme = useControlTheme()
  const { ref, hovered, gestures } = usePress(() => onValueChange?.(!value))
  const track = value ? (hovered ? theme.accentHover : theme.accent) : hovered ? theme.subtleBg : theme.inputBg
  return (
    <View
      ref={ref}
      gestureRecognizers={gestures}
      style={{ background: track, borderColor: value ? theme.accent : theme.textTertiary, cornerRadius: 10 }}
      layout={{
        width: 40,
        height: 20,
        borderWidth: 1,
        paddingHorizontal: 3,
        justifyContent: 'center',
        alignItems: value ? 'flex-end' : 'flex-start',
      }}
    >
      <View
        style={{ background: value ? theme.accentText : theme.textSecondary, cornerRadius: 6 }}
        layout={{ width: 12, height: 12 }}
      />
    </View>
  )
}

/** A track with its first `fraction` filled. */
function Track({ fraction, height, children }: { fraction: number; height: number; children?: ReactNode }) {
  const theme = useControlTheme()
  return (
    <View
      style={{ background: theme.inputBorder, cornerRadius: height / 2 }}
      layout={{ flexDirection: 'row', height: height, alignSelf: 'stretch' }}
    >
      <View style={{ background: theme.accent, cornerRadius: height / 2 }} layout={{ width: `${fraction * 100}%` }} />
      {children}
    </View>
  )
}

function fractionOf(value: number, min: number, max: number) {
  return max > min ? Math.min(1, Math.max(0, (value - min) / (max - min))) : 0
}

type ProgressIndicatorProps = Pick<NativeProgressIndicatorProps, 'variant' | 'value' | 'min' | 'max' | 'size'>

export function ProgressIndicator({ value = 0, min = 0, max = 100 }: ProgressIndicatorProps) {
  return <Track fraction={fractionOf(value, min, max)} height={4} />
}

type SliderProps = Pick<NativeSliderProps, 'value' | 'min' | 'max' | 'onValueChange' | 'layout'>

const thumbSize = 18

export function Slider({ value, min = 0, max = 100, onValueChange, layout }: SliderProps) {
  const theme = useControlTheme()
  const { ref: sizeRef, size } = useViewSize()
  const latest = useRef({ value: value, min: min, max: max, width: 0, onValueChange: onValueChange })
  latest.current = { value: value, min: min, max: max, width: size?.width ?? 0, onValueChange: onValueChange }
  const gestures = useMemo(() => {
    let startValue = 0
    const pan = new PanGestureRecognizer()
    pan.onPan = (recognizer, view) => {
      const current = latest.current
      if (recognizer.state === GestureRecognizerState.Began) {
        startValue = current.value
      }
      const travel = current.width - thumbSize
      if (travel <= 0) {
        return
      }
      const next = startValue + (recognizer.translation(view).x / travel) * (current.max - current.min)
      current.onValueChange?.(Math.min(current.max, Math.max(current.min, next)))
    }
    return [pan]
  }, [])
  const fraction = fractionOf(value, min, max)
  return (
    <View ref={sizeRef} gestureRecognizers={gestures} layout={{ height: 24, justifyContent: 'center', ...layout }}>
      <Track fraction={fraction} height={4} />
      <View
        style={{ background: theme.accent, borderColor: theme.cardElevatedBg, cornerRadius: thumbSize / 2 }}
        layout={{
          position: 'absolute',
          left: fraction * Math.max(0, (size?.width ?? 0) - thumbSize),
          top: (24 - thumbSize) / 2,
          width: thumbSize,
          height: thumbSize,
          borderWidth: 4,
        }}
      />
    </View>
  )
}

type PopUpButtonProps = Pick<NativePopUpButtonProps, 'options' | 'selectedId' | 'onSelect'>

/** Opens its options in a native menu. */
export function PopUpButton({ options, selectedId, onSelect }: PopUpButtonProps) {
  const theme = useControlTheme()
  const { ref, hovered, gestures } = usePress(() => {
    if (ref.current === null) {
      return
    }
    DesktopMenu.showContextMenu(
      options.map((option, index) => ({
        id: option.id,
        label: option.label,
        checked: option.id === selectedId,
        onClick: () => {
          onSelect?.(option.id, index)
        },
      })),
      { view: ref.current, x: 0, y: 30 },
    )
  })
  return (
    <View
      ref={ref}
      gestureRecognizers={gestures}
      style={{
        background: hovered ? theme.subtleBg : theme.cardElevatedBg,
        borderColor: theme.inputBorder,
        cornerRadius: 5,
      }}
      layout={{
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 14,
        minWidth: 96,
        paddingVertical: 5,
        paddingHorizontal: 11,
        borderWidth: 1,
      }}
    >
      <Text fontSize={13} color={theme.textPrimary}>
        {options.find((option) => option.id === selectedId)?.label ?? ''}
      </Text>
      <Text fontSize={9} color={theme.textSecondary}>
        ▼
      </Text>
    </View>
  )
}
