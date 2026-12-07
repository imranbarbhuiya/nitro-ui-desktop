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
  SegmentedSegment,
  SegmentedTrackingMode,
} from '../specs/DesktopControlTypes'
import { NativeDesktopSegmentedControl } from '../specs/NativeDesktopSegmentedControl.nitro'

interface NativeDesktopSegmentedControlHostProps extends Omit<SharedViewProps, 'children'> {
  segments: SegmentedSegment[]
  selectedIndex: number
  selectedIndices: number[]
  trackingMode: SegmentedTrackingMode
  disabled: boolean
  controlSize: ControlSize
  tintColor: ColorValue | undefined
  tooltip: string | undefined
  accessibilityLabel: string | undefined
}

declare module 'nitro-ui-renderer' {
  interface ViewDefinitionMap {
    DesktopSegmentedControl: {
      view: NativeDesktopSegmentedControl
      props: NativeDesktopSegmentedControlHostProps
    }
  }
}

const DesktopSegmentedControlHost = registerView(
  'DesktopSegmentedControl',
  () => new NativeDesktopSegmentedControl(),
  {
    ...viewPropsSetters,
    segments: (view, value) => { view.segments = value },
    selectedIndex: (view, value) => { view.selectedIndex = value },
    selectedIndices: (view, value) => { view.selectedIndices = value },
    trackingMode: (view, value) => { view.trackingMode = value },
    disabled: (view, value) => { view.disabled = value },
    controlSize: (view, value) => { view.controlSize = value },
    tintColor: (view, value) => { view.tintColor = value === undefined ? undefined : processColor(value) },
    tooltip: (view, value) => { view.tooltip = value },
    accessibilityLabel: (view, value) => { view.accessibilityLabel = value },
  },
)

export interface SegmentedControlProps extends Omit<SharedViewProps, 'children'> {
  segments: SegmentedSegment[]
  selectedIndex?: number
  selectedIndices?: number[]
  trackingMode?: SegmentedTrackingMode
  disabled?: boolean
  size?: ControlSize
  tintColor?: ColorValue
  tooltip?: string
  accessibilityLabel?: string
  onSelect?: (index: number, segmentId: string) => void
  onSelectedIndicesChange?: (indices: number[]) => void
}

const emptyIndices: number[] = []

/** Native desktop segmented control (`NSSegmentedControl` on macOS). */
export function SegmentedControl(props: SegmentedControlProps) {
  const {
    segments,
    selectedIndex = -1,
    selectedIndices = emptyIndices,
    trackingMode = 'selectOne',
    disabled = false,
    size = 'regular',
    tintColor,
    tooltip,
    accessibilityLabel,
    onSelect,
    onSelectedIndicesChange,
    ...viewProps
  } = props

  const latestProps = useRef(props)
  useLayoutEffect(() => {
    latestProps.current = props
  })

  const attachRef = useCallback((nativeView: NativeDesktopSegmentedControl | null) => {
    if (nativeView === null) {
      return
    }
    nativeView.setOnSelect((index, segmentId) => {
      latestProps.current.onSelect?.(index, segmentId)
    })
    nativeView.setOnSelectedIndicesChange((indices) => {
      latestProps.current.onSelectedIndicesChange?.(indices)
    })
    return () => {
      nativeView.setOnSelect(undefined)
      nativeView.setOnSelectedIndicesChange(undefined)
    }
  }, [])

  return (
    <DesktopSegmentedControlHost
      {...viewProps}
      ref={attachRef}
      segments={segments}
      selectedIndex={selectedIndex}
      selectedIndices={selectedIndices}
      trackingMode={trackingMode}
      disabled={disabled}
      controlSize={size}
      tintColor={tintColor}
      tooltip={tooltip}
      accessibilityLabel={accessibilityLabel}
    />
  )
}
