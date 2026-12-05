import { useEffect, useMemo, useRef, useState } from 'react'
import {
  GestureRecognizerState,
  LongPressGestureRecognizer,
  PanGestureRecognizer,
  TapGestureRecognizer,
  Text,
  useRootContext,
  View,
  type ViewRef,
} from 'nitro-ui-renderer'
import { useExampleTheme } from '../theme'

export function GesturesKeysScreen() {
  const theme = useExampleTheme()
  const controller = useRootContext()
  const panContainerRef = useRef<ViewRef | null>(null)

  const [twoTouchTaps, setTwoTouchTaps] = useState(0)
  const [nestedParentTaps, setNestedParentTaps] = useState(0)
  const [nestedChildTaps, setNestedChildTaps] = useState(0)
  const [disabledParentTaps, setDisabledParentTaps] = useState(0)
  const [disabledChildTaps, setDisabledChildTaps] = useState(0)
  const [dragOutTaps, setDragOutTaps] = useState(0)
  const [lastTapTouchesAfterEnd, setLastTapTouchesAfterEnd] = useState(-1)
  const [panStatus, setPanStatus] = useState('idle')
  const [panOffset, setPanOffset] = useState({ x: 0, y: 0 })
  const [longPressCount, setLongPressCount] = useState(0)
  const [longPressState, setLongPressState] = useState('possible')
  const [cmdKCount, setCmdKCount] = useState(0)
  const [plainJCount, setPlainJCount] = useState(0)

  useEffect(() => {
    const subCmdK = controller.addOnKeyPressedListener('k', ['command'], () => {
      setCmdKCount((value) => value + 1)
    })
    const subPlainJ = controller.addOnKeyPressedListener('j', [], () => {
      setPlainJCount((value) => value + 1)
    })
    return () => {
      subCmdK.remove()
      subPlainJ.remove()
    }
  }, [controller])

  const twoTouchGesture = useMemo(() => {
    const gesture = new TapGestureRecognizer()
    gesture.numberOfTouchesRequired = 2
    gesture.onTap = () => {
      setTwoTouchTaps((value) => value + 1)
    }
    return [gesture]
  }, [])

  const nestedParentGesture = useMemo(() => {
    const gesture = new TapGestureRecognizer()
    gesture.onTap = () => {
      setNestedParentTaps((value) => value + 1)
    }
    return [gesture]
  }, [])

  const nestedChildGesture = useMemo(() => {
    const gesture = new TapGestureRecognizer()
    gesture.onTap = (recognizer) => {
      setLastTapTouchesAfterEnd(recognizer.numberOfTouches)
      setNestedChildTaps((value) => value + 1)
    }
    return [gesture]
  }, [])

  const disabledParentGesture = useMemo(() => {
    const gesture = new TapGestureRecognizer()
    gesture.onTap = () => {
      setDisabledParentTaps((value) => value + 1)
    }
    return [gesture]
  }, [])

  const disabledChildGesture = useMemo(() => {
    const gesture = new TapGestureRecognizer()
    gesture.isEnabled = false
    gesture.onTap = () => {
      setDisabledChildTaps((value) => value + 1)
    }
    return [gesture]
  }, [])

  const dragOutGesture = useMemo(() => {
    const gesture = new TapGestureRecognizer()
    gesture.onTap = () => {
      setDragOutTaps((value) => value + 1)
    }
    return [gesture]
  }, [])

  const panGesture = useMemo(() => {
    const gesture = new PanGestureRecognizer()
    gesture.onPan = (recognizer, view) => {
      const parent = panContainerRef.current ?? view
      const tr = recognizer.translation(parent)
      const vel = recognizer.velocity(parent)
      setPanOffset({ x: tr.x, y: tr.y })
      let stateName = 'other'
      if (recognizer.state === GestureRecognizerState.Began) stateName = 'began'
      else if (recognizer.state === GestureRecognizerState.Changed) stateName = 'changed'
      else if (recognizer.state === GestureRecognizerState.Ended) stateName = 'ended'
      setPanStatus(
        `${stateName} dx=${Math.round(tr.x)} dy=${Math.round(tr.y)} vx=${Math.round(vel.x)} t=${recognizer.numberOfTouches}`,
      )
    }
    return [gesture]
  }, [])

  const longPressGesture = useMemo(() => {
    const gesture = new LongPressGestureRecognizer()
    gesture.minimumPressDuration = 0.08
    gesture.allowableMovement = 10
    gesture.onLongPress = (recognizer) => {
      if (recognizer.state === GestureRecognizerState.Began) {
        setLongPressState('began')
        setLongPressCount((value) => value + 1)
      } else if (recognizer.state === GestureRecognizerState.Ended) {
        setLongPressState('ended')
      }
    }
    return [gesture]
  }, [])

  return (
    <View layout={{ flex: 1, padding: 18, gap: 12 }}>
      <View
        style={{ background: theme.surface, cornerRadius: 12, borderColor: theme.border }}
        layout={{ padding: 12, gap: 10, borderWidth: 1 }}
      >
        <Text fontSize={15} fontWeight="bold" color={theme.textStrong}>
          {`Tap Edge Cases (touchesAfterEnd=${lastTapTouchesAfterEnd})`}
        </Text>
        <View layout={{ flexDirection: 'row', gap: 10 }}>
          <View
            style={{ background: '#fee2e2', cornerRadius: 8 }}
            layout={{ padding: 10, width: 130 }}
            gestureRecognizers={twoTouchGesture}
          >
            <Text fontSize={12} fontWeight="semibold" color="#991b1b">
              {`2-Touch Tap: ${twoTouchTaps}`}
            </Text>
          </View>

          <View
            style={{ background: '#dbeafe', cornerRadius: 8 }}
            layout={{ padding: 8, width: 165, gap: 4 }}
            gestureRecognizers={nestedParentGesture}
          >
            <Text fontSize={11} color="#1e40af">
              {`Nested Parent: ${nestedParentTaps}`}
            </Text>
            <View
              style={{ background: '#2563eb', cornerRadius: 6 }}
              layout={{ paddingVertical: 6, paddingHorizontal: 8 }}
              gestureRecognizers={nestedChildGesture}
            >
              <Text fontSize={11} fontWeight="semibold" color="#ffffff">
                {`Nested Child: ${nestedChildTaps}`}
              </Text>
            </View>
          </View>

          <View
            style={{ background: '#dcfce7', cornerRadius: 8 }}
            layout={{ padding: 8, width: 165, gap: 4 }}
            gestureRecognizers={disabledParentGesture}
          >
            <Text fontSize={11} color="#166534">
              {`Enabled Parent: ${disabledParentTaps}`}
            </Text>
            <View
              style={{ background: '#16a34a', cornerRadius: 6 }}
              layout={{ paddingVertical: 6, paddingHorizontal: 8 }}
              gestureRecognizers={disabledChildGesture}
            >
              <Text fontSize={11} fontWeight="semibold" color="#ffffff">
                {`Disabled Child: ${disabledChildTaps}`}
              </Text>
            </View>
          </View>

          <View
            style={{ background: '#fef3c7', cornerRadius: 8 }}
            layout={{ padding: 10, width: 120 }}
            gestureRecognizers={dragOutGesture}
          >
            <Text fontSize={12} fontWeight="semibold" color="#92400e">
              {`DragOut Tap: ${dragOutTaps}`}
            </Text>
          </View>
        </View>
      </View>

      <View layout={{ flexDirection: 'row', gap: 12, flex: 1 }}>
        <View
          ref={panContainerRef}
          style={{ background: theme.surface, cornerRadius: 12, borderColor: theme.border }}
          layout={{ flex: 1, padding: 12, gap: 8, borderWidth: 1 }}
        >
          <Text fontSize={13} fontWeight="bold" color={theme.textStrong}>
            {`Pan: ${panStatus}`}
          </Text>
          <View
            style={{
              background: '#6366f1',
              cornerRadius: 10,
              translateX: panOffset.x,
              translateY: panOffset.y,
            }}
            layout={{ width: 100, height: 48, justifyContent: 'center', alignItems: 'center' }}
            gestureRecognizers={panGesture}
          >
            <Text fontSize={12} fontWeight="semibold" color="#ffffff">
              Drag Me
            </Text>
          </View>
        </View>

        <View
          style={{ background: theme.surface, cornerRadius: 12, borderColor: theme.border }}
          layout={{ width: 250, padding: 12, gap: 10, borderWidth: 1 }}
        >
          <View
            style={{ background: '#0ea5e9', cornerRadius: 8 }}
            layout={{ padding: 10 }}
            gestureRecognizers={longPressGesture}
          >
            <Text fontSize={12} fontWeight="semibold" color="#ffffff">
              {`LongPress: ${longPressCount} (${longPressState})`}
            </Text>
          </View>
          <View style={{ background: theme.chip, cornerRadius: 8 }} layout={{ padding: 10, gap: 4 }}>
            <Text fontSize={12} fontWeight="semibold" color={theme.text}>
              {`Key Cmd+K: ${cmdKCount}`}
            </Text>
            <Text fontSize={12} fontWeight="semibold" color={theme.text}>
              {`Key J: ${plainJCount}`}
            </Text>
          </View>
        </View>
      </View>
    </View>
  )
}
