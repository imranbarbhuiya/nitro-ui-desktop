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

function record(list: 'listPan' | 'outerPan', state: GestureRecognizerState) {
  const nesting = probeState.nesting
  nesting[list] = nesting[list] === '' ? stateNames[state] : `${nesting[list]},${stateNames[state]}`
}

const lines = Array.from({ length: 10 }, (_, index) => `Line ${index + 1}`)

/**
 * Gestures around other views: a list with a pan whose keyed items (each with a tap) React reorders while a drag is on,
 * a text field with a tap of its own, and a view with a tap and a pan around a scroll view.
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
          <View key={item} style={{ background: theme.chip, cornerRadius: 8 }} layout={{ height: 36, justifyContent: 'center', paddingHorizontal: 12 }} gestureRecognizers={itemGestures}>
            <Text fontSize={13} color={theme.textStrong}>
              {`Item ${item}`}
            </Text>
          </View>
        ))}
      </View>
      <TextInput defaultValue="A text field with a tap of its own" gestureRecognizers={inputGestures} />
      <View style={{ background: theme.card, cornerRadius: 12, borderColor: theme.border }} layout={{ padding: 8, borderWidth: 1 }} gestureRecognizers={outerGestures}>
        <ScrollView layout={{ flex: 0, height: 120 }}>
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
    </View>
  )
}
