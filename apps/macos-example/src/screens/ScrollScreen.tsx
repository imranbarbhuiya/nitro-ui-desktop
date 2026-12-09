import { useEffect, useState } from 'react'
import { ScrollView, ScrollViewContent, Text, View, type ScrollEvent } from 'nitro-ui-renderer'
import { useExampleTheme } from '../theme'

const verticalRows = Array.from({ length: 14 }, (_, index) => index + 1)
const horizontalCards = Array.from({ length: 8 }, (_, index) => index + 1)
const horizontalContentWidth = horizontalCards.length * 140 + (horizontalCards.length - 1) * 10 + 16
const ALL_DEFERRED_ROWS = Array.from({ length: 200 }, (_, index) => index)
const NESTED_H_CARDS = Array.from({ length: 8 }, (_, index) => index + 1)

type ScrollTestMode = 'default' | 'direct' | 'wrapped' | 'nested' | 'offset'
/** Where 'offset' mode lays out its content: 128 points down, 40 points up, or 30 points right. */
type OffsetCase = 'top' | 'negative' | 'left'

interface ScrollTestBridge {
  setMode: (mode: ScrollTestMode) => void
  removeFirst: (count: number) => void
  trimTo: (count: number) => void
  collapseHeader: (keepDocHeight: boolean) => void
  setTransformTarget: (translateY: number) => void
  setTick: (tick: number) => void
  /** Passes `onScroll` to the 'direct' mode ScrollView, or removes it. */
  setScrollEventsEnabled: (enabled: boolean) => void
  setOffsetCase: (offsetCase: OffsetCase) => void
  /** The content offsets reported since the last call, as JSON. */
  takeScrollEvents: () => string
}

let scrollEvents: ScrollEvent['contentOffset'][] = []

function recordScrollEvent(event: ScrollEvent) {
  scrollEvents.push(event.contentOffset)
}

declare global {
  var __nitroScrollBridge: ScrollTestBridge | undefined
}

export function ScrollScreen() {
  const theme = useExampleTheme()
  const [mode, setMode] = useState<ScrollTestMode>('default')
  const [startIndex, setStartIndex] = useState(0)
  const [endIndex, setEndIndex] = useState(200)
  const [headerHeight, setHeaderHeight] = useState(1400)
  const [footerHeight, setFooterHeight] = useState(0)
  const [transformY, setTransformY] = useState(0)
  const [tick, setTick] = useState(0)
  const [scrollEventsEnabled, setScrollEventsEnabled] = useState(false)
  const [offsetCase, setOffsetCase] = useState<OffsetCase>('top')

  useEffect(() => {
    globalThis.__nitroScrollBridge = {
      setMode: (nextMode: ScrollTestMode) => {
        setMode(nextMode)
        setStartIndex(0)
        setEndIndex(200)
        setHeaderHeight(nextMode === 'wrapped' ? 1400 : 0)
        setFooterHeight(0)
        setTransformY(0)
        setTick(0)
        setOffsetCase('top')
      },
      removeFirst: (count: number) => {
        setStartIndex((prev) => Math.min(200, prev + count))
      },
      trimTo: (count: number) => {
        setEndIndex(Math.max(0, Math.min(200, count)))
      },
      collapseHeader: (keepDocHeight: boolean) => {
        setHeaderHeight(0)
        setFooterHeight(keepDocHeight ? 1400 : 0)
      },
      setTransformTarget: (nextY: number) => {
        setTransformY(nextY)
      },
      setTick: (nextTick: number) => {
        setTick(nextTick)
      },
      setScrollEventsEnabled: setScrollEventsEnabled,
      setOffsetCase: setOffsetCase,
      takeScrollEvents: () => {
        const taken = JSON.stringify(scrollEvents)
        scrollEvents = []
        return taken
      },
    }
    return () => {
      globalThis.__nitroScrollBridge = undefined
    }
  }, [])

  if (mode === 'direct') {
    const visibleSlice = ALL_DEFERRED_ROWS.slice(startIndex, endIndex)
    return (
      <View layout={{ flex: 1, padding: 12 }}>
        <ScrollView
          showsVerticalScrollIndicator={true}
          showsHorizontalScrollIndicator={false}
          contentInsetAdjustmentBehavior="never"
          onScroll={scrollEventsEnabled ? recordScrollEvent : undefined}
          style={{ background: '#ffffff' }}
          layout={{ flex: 1 }}
        >
          <ScrollViewContent layout={{ flexDirection: 'column' }}>
            {visibleSlice.map((row) => (
              <Text
                key={row}
                fontSize={13}
                color="#111827"
                numberOfLines={1}
                layout={{ height: 28 }}
              >
                {row === 0 && tick > 0 ? `Direct Deferred Row 0 #${tick}` : `Direct Deferred Row ${row}`}
              </Text>
            ))}
          </ScrollViewContent>
        </ScrollView>
      </View>
    )
  }

  if (mode === 'wrapped') {
    const visibleSlice = ALL_DEFERRED_ROWS.slice(startIndex, endIndex)
    return (
      <View layout={{ flex: 1, padding: 12 }}>
        <ScrollView
          showsVerticalScrollIndicator={true}
          showsHorizontalScrollIndicator={false}
          contentInsetAdjustmentBehavior="never"
          style={{ background: '#ffffff' }}
          layout={{ flex: 1 }}
        >
          <ScrollViewContent layout={{ flexDirection: 'column' }}>
            {headerHeight > 0 ? (
              <View style={{ background: '#e2e8f0' }} layout={{ height: headerHeight }}>
                <Text fontSize={14} color="#111827" numberOfLines={1}>
                  Collapsible Header
                </Text>
              </View>
            ) : null}
            {visibleSlice.map((row) => (
              <View
                key={row}
                style={row === 120 && transformY !== 0 ? { translateY: transformY } : undefined}
                layout={{ height: 28, justifyContent: 'center', paddingHorizontal: 12 }}
              >
                <Text fontSize={13} color="#111827" numberOfLines={1}>
                  {`Wrapped Deferred Row ${row}`}
                </Text>
              </View>
            ))}
            {footerHeight > 0 ? <View layout={{ height: footerHeight }} /> : null}
          </ScrollViewContent>
        </ScrollView>
      </View>
    )
  }

  if (mode === 'offset') {
    // As on iOS, the scroll range starts at zero and ends at the content's far edge: space before content
    // laid out with a margin stays reachable, and content pulled before zero is cut off.
    const margins = {
      top: { marginTop: 128 },
      negative: { marginTop: -40 },
      left: { marginLeft: 30 },
    }[offsetCase]
    return (
      <View layout={{ flex: 1, padding: 12 }}>
        <ScrollView
          key={offsetCase}
          contentInsetAdjustmentBehavior="never"
          style={{ background: '#cceeff' }}
          layout={{ flex: 0, flexShrink: 0, width: 280, height: 320 }}
        >
          <ScrollViewContent
            layout={{ width: offsetCase === 'left' ? 600 : 280, height: 1280, flexShrink: 0, ...margins }}
          >
            <View style={{ background: '#eeeeee' }} layout={{ height: 1200, flexShrink: 0 }}>
              <Text fontSize={13} color="#111827">
                Start of offset content
              </Text>
            </View>
            <View style={{ background: '#ff88bb' }} layout={{ height: 80, flexShrink: 0, justifyContent: 'center' }}>
              <Text fontSize={13} color="#111827">
                End of offset content
              </Text>
            </View>
          </ScrollViewContent>
        </ScrollView>
      </View>
    )
  }

  if (mode === 'nested') {
    return (
      <View layout={{ flex: 1, padding: 12 }}>
        <ScrollView
          showsVerticalScrollIndicator={true}
          showsHorizontalScrollIndicator={false}
          contentInsetAdjustmentBehavior="never"
          style={{ background: '#ffffff' }}
          layout={{ flex: 1 }}
        >
          <ScrollViewContent layout={{ flexDirection: 'column' }}>
            <View style={{ background: '#e2e8f0' }} layout={{ height: 1200 }}>
              <Text fontSize={14} color="#111827" numberOfLines={1}>
                Outer Spacer Top
              </Text>
            </View>
            <View layout={{ height: 92 }}>
              <ScrollView
                showsVerticalScrollIndicator={false}
                showsHorizontalScrollIndicator={true}
                contentInsetAdjustmentBehavior="never"
                style={{ background: '#f8fafc' }}
                layout={{ flex: 1, flexDirection: 'row' }}
              >
                <ScrollViewContent
                  layout={{
                    flexDirection: 'row',
                    flexShrink: 0,
                    width: horizontalContentWidth,
                    padding: 8,
                    gap: 10,
                  }}
                >
                  {NESTED_H_CARDS.map((card) => (
                    <View
                      key={card}
                      style={{ background: '#2563eb', cornerRadius: 8 }}
                      layout={{ width: 140, height: 72, flexShrink: 0, justifyContent: 'center', alignItems: 'center' }}
                    >
                      <Text fontSize={14} fontWeight="semibold" color="#ffffff" numberOfLines={1}>
                        {`Nested H-Card ${card}`}
                      </Text>
                    </View>
                  ))}
                </ScrollViewContent>
              </ScrollView>
            </View>
            <View layout={{ height: 800 }} />
          </ScrollViewContent>
        </ScrollView>
      </View>
    )
  }

  return (
    <View layout={{ flex: 1, padding: 18, gap: 12 }}>
      <Text fontSize={16} fontWeight="bold" color={theme.textStrong}>
        Vertical ScrollView with Nested Horizontal ScrollView
      </Text>
      <ScrollView
        showsVerticalScrollIndicator={true}
        showsHorizontalScrollIndicator={false}
        contentInsetAdjustmentBehavior="never"
        style={{ background: '#ffffff', cornerRadius: 12, borderColor: '#d7deea' }}
        layout={{ flex: 1, borderWidth: 1 }}
      >
        <ScrollViewContent layout={{ padding: 14, gap: 10 }}>
          <View layout={{ height: 92 }}>
            <ScrollView
              showsVerticalScrollIndicator={false}
              showsHorizontalScrollIndicator={true}
              contentInsetAdjustmentBehavior="never"
              style={{ background: '#f8fafc', cornerRadius: 8 }}
              layout={{ flex: 1, flexDirection: 'row' }}
            >
              <ScrollViewContent
                layout={{
                  flexDirection: 'row',
                  flexShrink: 0,
                  width: horizontalContentWidth,
                  padding: 8,
                  gap: 10,
                }}
              >
                {horizontalCards.map((card) => (
                  <View
                    key={card}
                    style={{
                      background: card % 2 === 0 ? '#2563eb' : '#0ea5e9',
                      cornerRadius: 8,
                    }}
                    layout={{ width: 140, height: 72, flexShrink: 0, justifyContent: 'center', alignItems: 'center' }}
                  >
                    <Text fontSize={14} fontWeight="semibold" color="#ffffff">
                      {`H-Card ${card}`}
                    </Text>
                  </View>
                ))}
              </ScrollViewContent>
            </ScrollView>
          </View>
          {verticalRows.map((row) => (
            <View
              key={row}
              style={{
                background: row % 2 === 0 ? '#eef2ff' : '#f1f5f9',
                cornerRadius: 8,
              }}
              layout={{ paddingVertical: 14, paddingHorizontal: 16 }}
            >
              <Text fontSize={14} fontWeight="medium" color="#1e293b">
                {`Scroll Row ${row}`}
              </Text>
            </View>
          ))}
        </ScrollViewContent>
      </ScrollView>
    </View>
  )
}
