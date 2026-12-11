import { useCallback, useEffect, useState } from 'react'
import { ScrollView, ScrollViewContent, Text, View, type ScrollEvent } from 'nitro-ui-renderer'
import { probeActions, probeState } from './probeState'
import { useExampleTheme } from './theme'

const allRows = Array.from({ length: 40 }, (_, index) => index + 1)
const chips = Array.from({ length: 16 }, (_, index) => `Chip ${index + 1}`)
const chipWidth = 96
const chipGap = 8
// Starlight fits an auto height to its content inside a scroll view, but not an auto width: a horizontal row needs one.
const chipRowWidth = chips.length * chipWidth + (chips.length - 1) * chipGap

/**
 A vertical list taller than the window and a horizontal chip row without an indicator, both reporting onScroll. The
 self-test can shorten the list (`scrollRows`) to check content that shrinks while scrolled.
 */
export function ScrollScreen() {
  const theme = useExampleTheme()
  const [rowCount, setRowCount] = useState(allRows.length)
  const rows = allRows.slice(0, rowCount)
  useEffect(() => {
    probeActions.scrollRows = (count) => setRowCount(count)
    return () => {
      delete probeActions.scrollRows
    }
  }, [])
  const [offset, setOffset] = useState({ x: 0, y: 0 })
  const onScroll = useCallback((event: ScrollEvent) => {
    probeState.scroll.events++
    probeState.scroll.x = event.contentOffset.x
    probeState.scroll.y = event.contentOffset.y
    setOffset(event.contentOffset)
  }, [])
  const onRowScroll = useCallback((event: ScrollEvent) => {
    probeState.scroll.rowEvents++
    probeState.scroll.rowX = event.contentOffset.x
  }, [])

  return (
    <View style={{ background: theme.canvas }} layout={{ flex: 1, flexDirection: 'column', padding: 24, gap: 12 }}>
      <Text fontSize={14} fontWeight="semibold" color={theme.textStrong}>
        {`Scroll offset: ${Math.round(offset.x)}, ${Math.round(offset.y)}`}
      </Text>
      <ScrollView onScroll={onScroll} style={{ background: theme.card, cornerRadius: 12, borderColor: theme.border }} layout={{ flex: 1, borderWidth: 1 }}>
        <ScrollViewContent layout={{ flexDirection: 'column', padding: 12, gap: 8 }}>
          {rows.map((row) => (
            <View key={row} style={{ background: theme.chip, cornerRadius: 8 }} layout={{ paddingVertical: 12, paddingHorizontal: 16 }}>
              <Text fontSize={14} color={theme.textStrong}>
                {`Row ${row}`}
              </Text>
            </View>
          ))}
        </ScrollViewContent>
      </ScrollView>
      <ScrollView onScroll={onRowScroll} showsHorizontalScrollIndicator={false} layout={{ flex: 0, height: 52, flexDirection: 'row' }}>
        <ScrollViewContent layout={{ flexDirection: 'row', flexShrink: 0, width: chipRowWidth, gap: chipGap, paddingVertical: 6 }}>
          {chips.map((chip) => (
            <View key={chip} style={{ background: theme.countBackground, cornerRadius: 18 }} layout={{ width: chipWidth, flexShrink: 0, paddingVertical: 10, alignItems: 'center' }}>
              <Text fontSize={13} fontWeight="medium" color={theme.countText}>
                {chip}
              </Text>
            </View>
          ))}
        </ScrollViewContent>
      </ScrollView>
    </View>
  )
}
