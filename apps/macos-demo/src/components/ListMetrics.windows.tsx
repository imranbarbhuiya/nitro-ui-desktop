import { useEffect, useState } from 'react'
import type { ListMetricsProps } from './ListMetrics'
import { formatCount } from '../format'
import { MetricTile } from './DemoPrimitives'

/** What the list reports to JavaScript: this target has no native host that reads the list view, as the macOS app has. */
export function ListMetrics({ theme, itemCount, readScrollOffset }: ListMetricsProps) {
  const [offset, setOffset] = useState(0)
  useEffect(() => {
    const timer = setInterval(() => {
      setOffset(Math.round(readScrollOffset()))
    }, 160)
    return () => {
      clearInterval(timer)
    }
  }, [readScrollOffset])

  return (
    <>
      <MetricTile
        label="Rows"
        value={formatCount(itemCount)}
        detail="Recycled as they scroll"
        theme={theme}
        accentColor={theme.accent}
      />
      <MetricTile label="Scroll Offset" value={`${formatCount(offset)} px`} detail="From the top of the list" theme={theme} />
    </>
  )
}
