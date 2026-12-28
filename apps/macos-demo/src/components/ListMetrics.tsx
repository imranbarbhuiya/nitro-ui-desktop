import { useEffect, useState } from 'react'
import { Text, View } from 'nitro-ui-renderer'
import { ProgressIndicator } from '../controls'
import { getNativeListMetrics, type NativeListMetrics } from '../host'
import type { DemoTheme } from '../theme'
import { MetricTile } from './DemoPrimitives'

export interface ListMetricsProps {
  theme: DemoTheme
  /** How many rows the list has, sections included. */
  itemCount: number
  /** The list's last reported scroll offset, in points. */
  readScrollOffset: () => number
}

/** What AppKit reports about the inbox's table view, sampled while it shows. */
export function ListMetrics({ theme, itemCount }: ListMetricsProps) {
  const [nativeMetrics, setNativeMetrics] = useState<NativeListMetrics>({
    totalItems: itemCount,
    activeCells: 0,
    pooledCells: 0,
    liveCells: 0,
    scrollOffsetY: 0,
    maxScrollOffsetY: 0,
    firstVisibleRow: 0,
    lastVisibleRow: 0,
  })

  // Poll live native cell counts & scroll offset.
  useEffect(() => {
    const sample = () => {
      setNativeMetrics(getNativeListMetrics())
    }
    sample()
    const timer = setInterval(sample, 160)
    return () => {
      clearInterval(timer)
    }
  }, [])

  const progressPct =
    nativeMetrics.maxScrollOffsetY > 0
      ? Math.min(100, Math.max(0, Math.round((nativeMetrics.scrollOffsetY / nativeMetrics.maxScrollOffsetY) * 100)))
      : 0

  return (
    <>
      <MetricTile
        label="Live Cells"
        value={String(nativeMetrics.liveCells)}
        detail={`${nativeMetrics.activeCells} active · ${nativeMetrics.pooledCells} pooled`}
        theme={theme}
        accentColor={theme.accent}
      />
      <MetricTile
        label="Visible Rows"
        value={
          nativeMetrics.firstVisibleRow >= 0
            ? `${nativeMetrics.firstVisibleRow + 1}–${nativeMetrics.lastVisibleRow + 1}`
            : '--'
        }
        detail={`of ${nativeMetrics.totalItems.toLocaleString()}`}
        theme={theme}
      />
      <View
        style={{
          background: theme.cardBg,
          cornerRadius: 10,
          borderColor: theme.cardBorder,
        }}
        layout={{ flex: 1, paddingVertical: 11, paddingHorizontal: 14, gap: 6, borderWidth: 1, justifyContent: 'center' }}
      >
        <View layout={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
          <Text fontSize={11} fontWeight="medium" color={theme.textTertiary}>
            Scroll Position
          </Text>
          <Text fontSize={12} fontWeight="bold" color={theme.textPrimary}>
            {`${progressPct}%`}
          </Text>
        </View>
        <ProgressIndicator variant="bar" value={progressPct} min={0} max={100} size="small" />
      </View>
    </>
  )
}
