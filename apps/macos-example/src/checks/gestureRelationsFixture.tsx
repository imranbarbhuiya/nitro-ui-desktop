import { useEffect, useMemo, useRef } from 'react'
import {
  GestureRecognizerState,
  LongPressGestureRecognizer,
  PanGestureRecognizer,
  ScrollView,
  ScrollViewContent,
  TapGestureRecognizer,
  Text,
  View,
  type GestureRecognizer,
} from 'nitro-ui-renderer'
import type { ScrollView as ScrollViewRef } from 'nitro-ui-renderer/hybrids'

/** What each gesture of the fixture did, by name. */
const counts: Record<string, number> = {}
let tapLocation = ''
let scrollView: ScrollViewRef | null = null

function count(name: string): void {
  counts[name] = (counts[name] ?? 0) + 1
}

declare global {
  var __nitroMountGestureRelations: ((mounted: boolean) => void) | undefined
  var __nitroGestureRelations:
    | {
        snapshot(): string
        setScrolling(isEnabled: boolean): void
      }
    | undefined
}

globalThis.__nitroGestureRelations = {
  snapshot: () => JSON.stringify({ counts: counts, tapLocation: tapLocation }),
  setScrolling: (isEnabled) => {
    if (scrollView !== null) scrollView.panGestureRecognizer.isEnabled = isEnabled
  },
}

function countingTap(name: string, taps = 1): TapGestureRecognizer {
  const gesture = new TapGestureRecognizer()
  gesture.numberOfTapsRequired = taps
  gesture.onTap = () => count(name)
  return gesture
}

function countingPan(name: string): PanGestureRecognizer {
  const gesture = new PanGestureRecognizer()
  gesture.onPan = (recognizer) => {
    if (recognizer.state === GestureRecognizerState.Began) count(name)
  }
  return gesture
}

/** A target with a gesture of its own inside a view with another one. */
function Nested({ label, outer, inner }: { label: string; outer: GestureRecognizer[]; inner: GestureRecognizer[] }) {
  return (
    <View layout={{ padding: 8 }} style={{ background: '#dbeafe' }} gestureRecognizers={outer}>
      <View layout={{ height: 28, justifyContent: 'center' }} style={{ background: '#93c5fd' }} gestureRecognizers={inner}>
        <Text fontSize={13}>{label}</Text>
      </View>
    </View>
  )
}

/** Fixtures for `SelfTestRunner+GestureRelations.swift`. */
export function GestureRelationsFixture() {
  const scrollRef = useRef<ScrollViewRef | null>(null)
  const gestures = useMemo(() => {
    const both = [countingTap('single'), countingTap('double', 2)]

    // The single click waits until the double click can no longer come.
    const waitingDouble = countingTap('waitedForDouble', 2)
    const waitingSingle = countingTap('waitingSingle')
    waitingSingle.shouldRequireFailureOf = (_, other) => other === waitingDouble

    // The same relation, declared by the other side.
    const requiredDouble = countingTap('requiredDouble', 2)
    const requiredSingle = countingTap('requiredSingle')
    requiredDouble.shouldBeRequiredToFailBy = (_, other) => other === requiredSingle

    // A click waits for a long press that starts with a click of its own.
    const tapThenPress = new LongPressGestureRecognizer()
    tapThenPress.numberOfTapsRequired = 1
    const pressWaitingTap = countingTap('pressWaitingTap')
    pressWaitingTap.shouldRequireFailureOf = (_, other) => other === tapThenPress

    const runDouble = countingTap('runDouble', 2)
    const runPress = new LongPressGestureRecognizer()
    runPress.numberOfTapsRequired = 1
    runPress.minimumPressDuration = 0.05
    runPress.onLongPress = (recognizer) => {
      if (recognizer.state === GestureRecognizerState.Began) count('runPress')
    }
    const endlessPress = new LongPressGestureRecognizer()
    endlessPress.numberOfTapsRequired = Infinity
    endlessPress.onLongPress = () => count('endlessPress')

    const innerTap = countingTap('innerTap')
    innerTap.onTap = (recognizer, view) => {
      const location = recognizer.location(view)
      tapLocation = `${Math.round(location.x)},${Math.round(location.y)}`
      count('innerTap')
    }
    const togetherTap = countingTap('togetherInnerTap')
    togetherTap.shouldRecognizeSimultaneouslyWith = () => true
    const togetherPan = countingPan('togetherInnerPan')
    togetherPan.shouldRecognizeSimultaneouslyWith = () => true
    return {
      both: both,
      waiting: [waitingSingle, waitingDouble],
      // The other order: AppKit asks the double click first.
      required: [requiredDouble, requiredSingle],
      doubleOuter: [countingTap('outerDouble', 2)],
      singleInner: [countingTap('innerSingle')],
      press: [pressWaitingTap, tapThenPress],
      runTaps: [runDouble],
      runPresses: [runPress],
      endlessPress: [endlessPress],
      outer: [countingTap('outerTap'), countingPan('outerPan')],
      inner: [innerTap, countingPan('innerPan')],
      togetherOuter: [countingTap('togetherOuterTap'), countingPan('togetherOuterPan')],
      togetherInner: [togetherTap, togetherPan],
    }
  }, [])

  useEffect(() => {
    scrollView = scrollRef.current
    return () => {
      scrollView = null
    }
  }, [])

  return (
    <View layout={{ flex: 1, padding: 16, gap: 10 }}>
      <Nested label="GR Both" outer={[]} inner={gestures.both} />
      <Nested label="GR Waiting" outer={[]} inner={gestures.waiting} />
      <Nested label="GR Required" outer={[]} inner={gestures.required} />
      <Nested label="GR Around" outer={gestures.doubleOuter} inner={gestures.singleInner} />
      <View layout={{ flexDirection: 'row', gap: 10 }}>
        <Nested label="GR Press" outer={[]} inner={gestures.press} />
        <Nested label="GR Run Taps" outer={[]} inner={gestures.runTaps} />
        <Nested label="GR Run Presses" outer={[]} inner={gestures.runPresses} />
        <Nested label="GR Endless Press" outer={[]} inner={gestures.endlessPress} />
      </View>
      <Nested label="GR Exclusive" outer={gestures.outer} inner={gestures.inner} />
      <Nested label="GR Together" outer={gestures.togetherOuter} inner={gestures.togetherInner} />
      <ScrollView ref={scrollRef} layout={{ height: 60 }}>
        <ScrollViewContent>
          <View layout={{ height: 400 }}>
            <Text fontSize={13}>GR Scroll</Text>
          </View>
        </ScrollViewContent>
      </ScrollView>
    </View>
  )
}
