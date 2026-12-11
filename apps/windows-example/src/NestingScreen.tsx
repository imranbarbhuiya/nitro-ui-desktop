import { useEffect, useMemo, useRef, useState } from 'react'
import { GestureRecognizerState, PanGestureRecognizer, ScrollView, ScrollViewContent, TapGestureRecognizer, Text, TextInput, View } from 'nitro-ui-renderer'
import { probeActions, probeState } from './probeState'
import { useExampleTheme } from './theme'

const stateNames: Record<GestureRecognizerState, string> = {
  [GestureRecognizerState.Possible]: 'possible',
  [GestureRecognizerState.Began]: 'began',
  [GestureRecognizerState.Changed]: 'changed',
  [GestureRecognizerState.Ended]: 'ended',
  [GestureRecognizerState.Cancelled]: 'cancelled',
  [GestureRecognizerState.Failed]: 'failed',
}

function record(list: 'listPan' | 'outerPan' | 'inputAreaPan', state: GestureRecognizerState) {
  const nesting = probeState.nesting
  nesting[list] = nesting[list] === '' ? stateNames[state] : `${nesting[list]},${stateNames[state]}`
}

const lines = Array.from({ length: 10 }, (_, index) => `Line ${index + 1}`)
const slides = Array.from({ length: 8 }, (_, index) => `Slide ${index + 1}`)
const posts = Array.from({ length: 6 }, (_, index) => `Post ${index + 1}`)
const entries = Array.from({ length: 10 }, (_, index) => `Entry ${index + 1}`)
const pages = Array.from({ length: 5 }, (_, index) => `Page ${index + 1}`)
const slideWidth = 100
const pageWidth = 140

/**
 * Gestures around other views: a list with a pan whose keyed items (each with a tap) React reorders while a drag is on,
 * a text field with a tap of its own inside a view with a pan, a view with a tap and a pan around a scroll view, and scroll
 * views inside scroll views that scroll the other way (a carousel in a feed, a list in a pager).
 */
export function NestingScreen() {
  const theme = useExampleTheme()
  const [items, setItems] = useState(['A', 'B', 'C'])
  // With `reorder` armed, the list's pan changing moves the first item to the end, as a sortable list would.
  const reorder = useRef(false)

  const listGestures = useMemo(() => {
    const pan = new PanGestureRecognizer()
    pan.onPan = (recognizer, view) => {
      record('listPan', recognizer.state)
      const translation = recognizer.translation(view)
      probeState.nesting.listPanX = translation.x
      probeState.nesting.listPanY = translation.y
      if (recognizer.state === GestureRecognizerState.Changed && reorder.current) {
        reorder.current = false
        probeState.nesting.reorders++
        setItems((current) => [...current.slice(1), current[0] ?? ''])
      }
    }
    return [pan]
  }, [])
  const itemGestures = useMemo(() => {
    const tap = new TapGestureRecognizer()
    tap.onTap = () => {
      probeState.nesting.itemTaps++
    }
    return [tap]
  }, [])
  useEffect(() => {
    probeActions.nestingReorderOnPan = () => {
      reorder.current = true
    }
    return () => {
      delete probeActions.nestingReorderOnPan
    }
  }, [])
  useEffect(() => {
    probeState.nesting.order = items.join('')
  }, [items])

  const inputGestures = useMemo(() => {
    const tap = new TapGestureRecognizer()
    tap.onTap = () => {
      probeState.nesting.inputTaps++
    }
    return [tap]
  }, [])

  const inputAreaGestures = useMemo(() => {
    const pan = new PanGestureRecognizer()
    pan.onPan = (recognizer) => {
      record('inputAreaPan', recognizer.state)
    }
    return [pan]
  }, [])

  const outerGestures = useMemo(() => {
    const tap = new TapGestureRecognizer()
    tap.onTap = () => {
      probeState.nesting.outerTaps++
    }
    const pan = new PanGestureRecognizer()
    pan.onPan = (recognizer) => {
      record('outerPan', recognizer.state)
    }
    return [tap, pan]
  }, [])

  return (
    <View style={{ background: theme.canvas }} layout={{ flex: 1, flexDirection: 'column', padding: 24, gap: 12 }}>
      <View style={{ background: theme.card, cornerRadius: 12, borderColor: theme.border }} layout={{ padding: 8, gap: 6, borderWidth: 1 }} gestureRecognizers={listGestures}>
        {items.map((item) => (
          <View key={item} style={{ background: theme.chip, cornerRadius: 8 }} layout={{ height: 32, justifyContent: 'center', paddingHorizontal: 12 }} gestureRecognizers={itemGestures}>
            <Text fontSize={13} color={theme.textStrong}>
              {`Item ${item}`}
            </Text>
          </View>
        ))}
      </View>
      <View style={{ background: theme.card, cornerRadius: 12, borderColor: theme.border }} layout={{ padding: 6, borderWidth: 1 }} gestureRecognizers={inputAreaGestures}>
        <TextInput defaultValue="A text field with a tap of its own" gestureRecognizers={inputGestures} />
      </View>
      <View style={{ background: theme.card, cornerRadius: 12, borderColor: theme.border }} layout={{ padding: 8, borderWidth: 1 }} gestureRecognizers={outerGestures}>
        <ScrollView layout={{ flex: 0, height: 96 }}>
          <ScrollViewContent layout={{ flexDirection: 'column', gap: 6 }}>
            {lines.map((line) => (
              <View key={line} style={{ background: theme.chip, cornerRadius: 8 }} layout={{ paddingVertical: 8, paddingHorizontal: 12 }}>
                <Text fontSize={13} color={theme.textStrong}>
                  {line}
                </Text>
              </View>
            ))}
          </ScrollViewContent>
        </ScrollView>
      </View>
      <View layout={{ flexDirection: 'row', gap: 12, height: 130 }}>
        {/* A horizontal carousel at the top of a vertical feed. */}
        <ScrollView style={{ background: theme.card, cornerRadius: 12 }} layout={{ flex: 1 }}>
          <ScrollViewContent layout={{ flexDirection: 'column', gap: 6, padding: 6 }}>
            <ScrollView showsHorizontalScrollIndicator={false} layout={{ flex: 0, height: 44, flexDirection: 'row' }}>
              <ScrollViewContent layout={{ flexDirection: 'row', flexShrink: 0, width: slides.length * (slideWidth + 6), gap: 6 }}>
                {slides.map((slide) => (
                  <View key={slide} style={{ background: theme.chip, cornerRadius: 8 }} layout={{ width: slideWidth, justifyContent: 'center', paddingHorizontal: 10 }}>
                    <Text fontSize={13} color={theme.textStrong}>
                      {slide}
                    </Text>
                  </View>
                ))}
              </ScrollViewContent>
            </ScrollView>
            {posts.map((post) => (
              <View key={post} style={{ background: theme.chip, cornerRadius: 8 }} layout={{ height: 32, justifyContent: 'center', paddingHorizontal: 10 }}>
                <Text fontSize={13} color={theme.textStrong}>
                  {post}
                </Text>
              </View>
            ))}
          </ScrollViewContent>
        </ScrollView>
        {/* A vertical list as the first page of a horizontal pager. */}
        <ScrollView style={{ background: theme.card, cornerRadius: 12 }} layout={{ flex: 1, flexDirection: 'row' }}>
          <ScrollViewContent layout={{ flexDirection: 'row', flexShrink: 0, width: 160 + pages.length * (pageWidth + 6), gap: 6, padding: 6 }}>
            <ScrollView layout={{ flex: 0, width: 150, height: 118 }}>
              <ScrollViewContent layout={{ flexDirection: 'column', gap: 6 }}>
                {entries.map((entry) => (
                  <View key={entry} style={{ background: theme.chip, cornerRadius: 8 }} layout={{ height: 28, justifyContent: 'center', paddingHorizontal: 10 }}>
                    <Text fontSize={13} color={theme.textStrong}>
                      {entry}
                    </Text>
                  </View>
                ))}
              </ScrollViewContent>
            </ScrollView>
            {pages.map((page) => (
              <View key={page} style={{ background: theme.chip, cornerRadius: 8 }} layout={{ width: pageWidth, justifyContent: 'center', alignItems: 'center' }}>
                <Text fontSize={13} color={theme.textStrong}>
                  {page}
                </Text>
              </View>
            ))}
          </ScrollViewContent>
        </ScrollView>
      </View>
    </View>
  )
}
