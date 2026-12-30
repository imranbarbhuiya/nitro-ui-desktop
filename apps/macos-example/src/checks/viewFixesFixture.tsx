import { useEffect, useMemo, useRef, useState } from 'react'
import {
  AnimationCurve,
  GestureRecognizerState,
  LongPressGestureRecognizer,
  MaskedView,
  PanGestureRecognizer,
  TapGestureRecognizer,
  Text,
  View,
  type ViewRef,
} from 'nitro-ui-renderer'

type ViewFixesBridge = {
  setMaskText(text: string): void
  /** Starts a delayed animator that only native code keeps alive. */
  startDropped(delaySeconds: number): void
  /** Starts and pauses an animator, then drops it. */
  pauseAndDrop(): void
  /** Sets NaN gesture counts and lengths; the setters report an error instead of trapping. */
  setNaNCounts(): string
  /** An empty view that the native checks add views of their own to. */
  readonly stage: ViewRef | null
}

declare global {
  var __nitroViewFixes: ViewFixesBridge | undefined
}

let setMaskLabelText: ((text: string) => void) | undefined

/**
 * Holds its own state so a text change re-renders only this label, not the MaskedView. Tabular
 * digits keep the size unchanged, so the change triggers no layout pass either.
 */
function MaskLabel() {
  const [text, setText] = useState('MASK 1')
  useEffect(() => {
    setMaskLabelText = setText
    return () => {
      setMaskLabelText = undefined
    }
  }, [])
  return (
    <Text fontSize={28} fontWeight="bold" color="#000000" numberOfLines={1}>
      {text}
    </Text>
  )
}

/** Fixtures for the native view, gesture and animation checks in `SelfTestRunner+ViewFixes.swift`. */
export function ViewFixesFixture() {
  const [tapCount, setTapCount] = useState(0)
  const [shouldBeginCount, setShouldBeginCount] = useState(0)
  const [panState, setPanState] = useState('idle')
  const [panShouldBegin, setPanShouldBegin] = useState('0')
  const [outerTaps, setOuterTaps] = useState(0)
  const [decliningTaps, setDecliningTaps] = useState(0)
  const delayedBoxRef = useRef<ViewRef | null>(null)
  const pausedBoxRef = useRef<ViewRef | null>(null)
  const stageRef = useRef<ViewRef | null>(null)

  const tapGesture = useMemo(() => {
    const gesture = new TapGestureRecognizer()
    gesture.gestureRecognizerShouldBegin = () => {
      setShouldBeginCount((value) => value + 1)
      return true
    }
    gesture.onTap = () => setTapCount((value) => value + 1)
    return [gesture]
  }, [])

  const outerTapGesture = useMemo(() => {
    const gesture = new TapGestureRecognizer()
    gesture.onTap = () => setOuterTaps((value) => value + 1)
    return [gesture]
  }, [])

  const decliningTapGesture = useMemo(() => {
    const gesture = new TapGestureRecognizer()
    gesture.gestureRecognizerShouldBegin = () => false
    gesture.onTap = () => setDecliningTaps((value) => value + 1)
    return [gesture]
  }, [])

  const panGesture = useMemo(() => {
    const gesture = new PanGestureRecognizer()
    let asked = 0
    gesture.gestureRecognizerShouldBegin = (recognizer, view) => {
      asked += 1
      setPanShouldBegin(`${asked} dx=${Math.round(recognizer.translation(view).x)}`)
      return true
    }
    gesture.onPan = (recognizer) => {
      if (recognizer.state === GestureRecognizerState.Began) setPanState('began')
      else if (recognizer.state === GestureRecognizerState.Ended) setPanState('ended')
    }
    return [gesture]
  }, [])

  useEffect(() => {
    globalThis.__nitroViewFixes = {
      setMaskText(text) {
        setMaskLabelText?.(text)
      },
      startDropped(delaySeconds) {
        const box = delayedBoxRef.current
        if (box === null) return
        box.animate(0.05, AnimationCurve.Linear, () => {
          box.opacity = 0.25
        }).startAnimation(delaySeconds)
      },
      pauseAndDrop() {
        const box = pausedBoxRef.current
        if (box === null) return
        const animator = box.animate(5, AnimationCurve.Linear, () => {
          box.setTranslation(80, 0, 0)
        })
        animator.startAnimation()
        animator.pauseAnimation()
      },
      setNaNCounts() {
        const tap = new TapGestureRecognizer()
        tap.numberOfTapsRequired = 2
        tap.numberOfTapsRequired = Number.NaN
        tap.numberOfTouchesRequired = Number.NaN
        const pan = new PanGestureRecognizer()
        pan.minimumNumberOfTouches = Number.NaN
        pan.maximumNumberOfTouches = Number.NaN
        const press = new LongPressGestureRecognizer()
        press.minimumPressDuration = Number.NaN
        press.allowableMovement = Number.NaN
        return `taps=${tap.numberOfTapsRequired} press=${press.minimumPressDuration} move=${press.allowableMovement}`
      },
      get stage() {
        return stageRef.current
      },
    }
    return () => {
      globalThis.__nitroViewFixes = undefined
    }
  }, [])

  return (
    <View layout={{ flex: 1, padding: 20, gap: 16 }}>
      <View
        style={{ background: '#e2e8f0', cornerRadius: 10 }}
        layout={{ width: 320, height: 120, padding: 16, gap: 8 }}
        gestureRecognizers={panGesture}
      >
        <Text fontSize={12} color="#0f172a">{`VF Pan: ${panState}`}</Text>
        <Text fontSize={12} color="#0f172a">{`VF PanSB: ${panShouldBegin}`}</Text>
        <View
          style={{ background: '#2563eb', cornerRadius: 8 }}
          layout={{ width: 140, height: 44, justifyContent: 'center', alignItems: 'center' }}
          gestureRecognizers={tapGesture}
        >
          <Text fontSize={12} color="#ffffff">{`VF Tap: ${tapCount} SB: ${shouldBeginCount}`}</Text>
        </View>
      </View>
      <View
        style={{ background: '#fde68a', cornerRadius: 8 }}
        layout={{ width: 320, padding: 8 }}
        gestureRecognizers={outerTapGesture}
      >
        <View style={{ background: '#f59e0b', cornerRadius: 6 }} layout={{ padding: 8 }} gestureRecognizers={decliningTapGesture}>
          <Text fontSize={12} color="#0f172a">{`VF Decline: outer=${outerTaps} inner=${decliningTaps}`}</Text>
        </View>
      </View>
      <MaskedView
        layout={{ width: 240, height: 54 }}
        maskElement={
          <View layout={{ flex: 1, justifyContent: 'center', alignItems: 'center' }}>
            <MaskLabel />
          </View>
        }
      >
        <View style={{ background: '#7c3aed' }} layout={{ flex: 1 }} />
      </MaskedView>
      <View layout={{ flexDirection: 'row', gap: 12 }}>
        <View ref={delayedBoxRef} style={{ background: '#16a34a' }} layout={{ width: 60, height: 40 }}>
          <Text fontSize={10} color="#ffffff">
            VF Delayed
          </Text>
        </View>
        <View ref={pausedBoxRef} style={{ background: '#ea580c' }} layout={{ width: 60, height: 40 }}>
          <Text fontSize={10} color="#ffffff">
            VF Paused
          </Text>
        </View>
      </View>
      <View ref={stageRef} layout={{ width: 420, height: 220 }}>
        <Text fontSize={10}>VF Stage</Text>
      </View>
    </View>
  )
}
