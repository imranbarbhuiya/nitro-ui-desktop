import { iOS } from 'nitro-core'
import type { View } from 'nitro-ui-renderer/hybrids'
import type {
  ControlSize,
  SegmentedSegment,
  SegmentedTrackingMode,
} from './DesktopControlTypes'

export * from '#nitro/NativeDesktopSegmentedControl'

@iOS({ language: 'swift', implementation: { className: 'HybridDesktopSegmentedControl' } })
export declare class NativeDesktopSegmentedControl extends View {
  public constructor()

  segments: SegmentedSegment[]
  selectedIndex: number
  selectedIndices: number[]
  trackingMode: SegmentedTrackingMode
  disabled: boolean
  controlSize: ControlSize
  tintColor?: number
  tooltip?: string
  accessibilityLabel?: string

  setOnSelect(listener?: (index: number, segmentId: string) => void): void
  setOnSelectedIndicesChange(listener?: (indices: number[]) => void): void
}
