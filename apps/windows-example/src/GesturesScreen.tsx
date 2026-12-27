import { useEffect, useMemo, useRef, useState } from 'react'
import {
  GestureRecognizerState,
  LongPressGestureRecognizer,
  PanGestureRecognizer,
  ScrollView,
  ScrollViewContent,
  TapGestureRecognizer,
  Text,
  TextInput,
  View,
  type ViewRef,
} from 'nitro-ui-renderer'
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

/** Appends a reported state to one of the probe's state lists. */
function record(list: 'press' | 'pan' | 'row' | 'area' | 'hold', state: GestureRecognizerState) {
  const gestures = probeState.gestures
  gestures[list] = gestures[list] === '' ? stateNames[state] : `${gestures[list]},${stateNames[state]}`
}

const rows = Array.from({ length: 12 }, (_, index) => index + 1)

/**
 * A card with a long press, a tap and a double tap, a puck to drag (a pan, a tap and a two-finger tap) around its area, and a scroll view whose first
 * row has a long press, which the scroll view cancels when a touch drag scrolls it. The area has a pan of its own, and holds a chip that a tap hides,
 * one that a long press hides (each comes back after a moment) and a text field: their gestures and text selection take the pointer from the area's pan.
 */
export function GesturesScreen() {
  const theme = useExampleTheme()
  const areaRef = useRef<ViewRef | null>(null)
  const restingOffset = useRef({ x: 0, y: 0 })
  const [offset, setOffset] = useState({ x: 0, y: 0 })
  const [pressLabel, setPressLabel] = useState('Hold, tap or double-tap me')
  const [panLabel, setPanLabel] = useState('Drag the puck')
  const [dismissShown, setDismissShown] = useState(true)
  const [holdShown, setHoldShown] = useState(true)

  // For the self-test: the order the card's taps are listed in.
  const [doubleTapFirst, setDoubleTapFirst] = useState(false)
  const cardRecognizers = useMemo(() => {
    const press = new LongPressGestureRecognizer()
    press.onLongPress = (recognizer) => {
      record('press', recognizer.state)
      if (recognizer.state === GestureRecognizerState.Began) {
        setPressLabel('Holding')
      } else if (recognizer.state === GestureRecognizerState.Ended) {
        setPressLabel('Released after a long press')
      }
    }
    const tap = new TapGestureRecognizer()
    tap.onTap = () => {
      probeState.gestures.cardTaps++
      setPressLabel(`Tapped ${probeState.gestures.cardTaps} times`)
    }
    const doubleTap = new TapGestureRecognizer()
    doubleTap.numberOfTapsRequired = 2
    doubleTap.onTap = () => {
      probeState.gestures.cardDoubleTaps++
      setPressLabel(`Double-tapped ${probeState.gestures.cardDoubleTaps} times`)
    }
    // For the self-test: the tap waits until the double tap can no longer come. 2 lists the double tap first.
    probeActions.gesturesTapWaits = (on) => {
      tap.shouldRequireFailureOf = on === 0 ? undefined : (_, other) => other === doubleTap
      setDoubleTapFirst(on === 2)
    }
    return { press: press, tap: tap, doubleTap: doubleTap }
  }, [])
  const cardGestures = useMemo(() => {
    const { press, tap, doubleTap } = cardRecognizers
    return doubleTapFirst ? [press, doubleTap, tap] : [press, tap, doubleTap]
  }, [cardRecognizers, doubleTapFirst])

  const puckGestures = useMemo(() => {
    const pan = new PanGestureRecognizer()
    pan.onPan = (recognizer, view) => {
      const area = areaRef.current ?? view
      const translation = recognizer.translation(area)
      const velocity = recognizer.velocity(area)
      const gestures = probeState.gestures
      record('pan', recognizer.state)
      if (recognizer.state === GestureRecognizerState.Began) {
        gestures.panSpeed = 0
      }
      gestures.panX = translation.x
      gestures.panY = translation.y
      gestures.panSpeed = Math.max(gestures.panSpeed, Math.hypot(velocity.x, velocity.y))
      gestures.panTouches = Math.max(gestures.panTouches, recognizer.numberOfTouches)
      if (recognizer.state === GestureRecognizerState.Ended) {
        gestures.panEndSpeed = Math.hypot(velocity.x, velocity.y)
      }
      const next = { x: restingOffset.current.x + translation.x, y: restingOffset.current.y + translation.y }
      if (recognizer.state === GestureRecognizerState.Ended || recognizer.state === GestureRecognizerState.Cancelled) {
        restingOffset.current = next
      }
      setOffset(next)
      setPanLabel(`${stateNames[recognizer.state]}: ${Math.round(translation.x)}, ${Math.round(translation.y)} (${recognizer.numberOfTouches} touching)`)
    }
    const tap = new TapGestureRecognizer()
    tap.onTap = () => {
      probeState.gestures.puckTaps++
    }
    const pairTap = new TapGestureRecognizer()
    pairTap.numberOfTouchesRequired = 2
    pairTap.onTap = () => {
      probeState.gestures.puckPairTaps++
      setPanLabel(`Two-finger taps: ${probeState.gestures.puckPairTaps}`)
    }
    return [pan, tap, pairTap]
  }, [])

  // With `replaceArea` armed, the area's pan beginning makes React give the area a new pan while the old one is active.
  const replaceArea = useRef(false)
  const [areaVersion, setAreaVersion] = useState(0)
  const areaGestures = useMemo(() => {
    const pan = new PanGestureRecognizer()
    pan.onPan = (recognizer, view) => {
      record('area', recognizer.state)
      const velocity = recognizer.velocity(view)
      probeState.gestures.areaSpeed = recognizer.state === GestureRecognizerState.Began ? 0 : Math.max(probeState.gestures.areaSpeed, Math.hypot(velocity.x, velocity.y))
      if (recognizer.state === GestureRecognizerState.Began && replaceArea.current) {
        replaceArea.current = false
        setAreaVersion((version) => version + 1)
      }
    }
    const doubleTap = new TapGestureRecognizer()
    doubleTap.numberOfTapsRequired = 2
    doubleTap.onTap = () => {
      probeState.gestures.areaDoubleTaps++
    }
    return [pan, doubleTap]
  }, [areaVersion])
  useEffect(() => {
    probeActions.gesturesReplaceArea = () => {
      replaceArea.current = true
    }
    return () => {
      delete probeActions.gesturesReplaceArea
      delete probeActions.gesturesTapWaits
    }
  }, [])

  const dismissGestures = useMemo(() => {
    const tap = new TapGestureRecognizer()
    tap.onTap = (_recognizer, view) => {
      probeState.gestures.dismissTaps++
      // Out of the tree at once, inside the callback, as imperative code would; React's removal follows.
      view.parent?.removeChild(view)
      setDismissShown(false)
      setTimeout(() => setDismissShown(true), 600)
    }
    return [tap]
  }, [])

  const holdGestures = useMemo(() => {
    const press = new LongPressGestureRecognizer()
    press.onLongPress = (recognizer, view) => {
      record('hold', recognizer.state)
      if (recognizer.state === GestureRecognizerState.Began) {
        view.parent?.removeChild(view)
        setHoldShown(false)
        setTimeout(() => setHoldShown(true), 600)
      }
    }
    return [press]
  }, [])

  const rowGestures = useMemo(() => {
    const press = new LongPressGestureRecognizer()
    press.onLongPress = (recognizer) => {
      record('row', recognizer.state)
    }
    return [press]
  }, [])

  return (
    <View style={{ background: theme.canvas }} layout={{ flex: 1, flexDirection: 'column', padding: 24, gap: 12 }}>
      <View
        style={{ background: theme.countBackground, cornerRadius: 12 }}
        layout={{ height: 64, justifyContent: 'center', alignItems: 'center' }}
        gestureRecognizers={cardGestures}
      >
        <Text fontSize={15} fontWeight="semibold" color={theme.countText}>
          {pressLabel}
        </Text>
      </View>
      <View
        ref={areaRef}
        style={{ background: theme.card, cornerRadius: 12, borderColor: theme.border }}
        layout={{ flex: 1, padding: 12, gap: 8, borderWidth: 1 }}
        gestureRecognizers={areaGestures}
      >
        <Text fontSize={13} color={theme.textMuted}>
          {panLabel}
        </Text>
        <View layout={{ flex: 1, flexDirection: 'row', gap: 12 }}>
          <View layout={{ flex: 1 }}>
            <View
              style={{ background: '#6366f1', cornerRadius: 28, translateX: offset.x, translateY: offset.y }}
              layout={{ width: 112, height: 56, justifyContent: 'center', alignItems: 'center' }}
              gestureRecognizers={puckGestures}
            >
              <Text fontSize={13} fontWeight="semibold" color="#ffffff">
                Drag me
              </Text>
            </View>
          </View>
          <View layout={{ width: 240, gap: 8 }}>
            <View layout={{ height: 36 }}>
              {dismissShown ? (
                <View style={{ background: theme.chip, cornerRadius: 8 }} layout={{ height: 36, justifyContent: 'center', alignItems: 'center' }} gestureRecognizers={dismissGestures}>
                  <Text fontSize={13} color={theme.textStrong}>
                    Tap to dismiss
                  </Text>
                </View>
              ) : null}
            </View>
            <View layout={{ height: 36 }}>
              {holdShown ? (
                <View style={{ background: theme.chip, cornerRadius: 8 }} layout={{ height: 36, justifyContent: 'center', alignItems: 'center' }} gestureRecognizers={holdGestures}>
                  <Text fontSize={13} color={theme.textStrong}>
                    Hold to hide
                  </Text>
                </View>
              ) : null}
            </View>
            <TextInput defaultValue="Drag across this text to select it" />
          </View>
        </View>
      </View>
      <ScrollView style={{ background: theme.card, cornerRadius: 12, borderColor: theme.border }} layout={{ flex: 0, height: 120, borderWidth: 1 }}>
        <ScrollViewContent layout={{ flexDirection: 'column', padding: 8, gap: 8 }}>
          {rows.map((row) => (
            <View
              key={row}
              style={{ background: theme.chip, cornerRadius: 8 }}
              layout={{ paddingVertical: 10, paddingHorizontal: 14 }}
              gestureRecognizers={row === 1 ? rowGestures : undefined}
            >
              <Text fontSize={13} color={theme.textStrong}>
                {row === 1 ? 'Row 1: hold me, or drag to scroll' : `Row ${row}`}
              </Text>
            </View>
          ))}
        </ScrollViewContent>
      </ScrollView>
    </View>
  )
}
