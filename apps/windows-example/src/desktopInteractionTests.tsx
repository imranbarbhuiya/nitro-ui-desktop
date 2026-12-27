import { useEffect, useMemo, useRef, useState } from 'react'
import {
  attachDesktopInteraction, createDesktopWindow, useDesktopInteraction,
  type DesktopPointerEvent, type DesktopViewAttachment, type DesktopWindow,
} from 'nitro-ui-desktop'
import { ScrollView, ScrollViewContent, TapGestureRecognizer, View, type ViewRef } from 'nitro-ui-renderer'
import { check, mustThrow } from './desktopTests'
import { probeState } from './probeState'

const state = probeState.desktopInteraction
type Phase = 'initial' | 'edited' | 'moved'
let child: DesktopWindow | undefined
let current: { view: ViewRef, handle: DesktopViewAttachment, change: (phase: Phase) => void } | undefined
let replacement: DesktopViewAttachment | undefined

function target() {
  if (!current) throw new Error('missing interaction target')
  return current
}

function button(event: DesktopPointerEvent) {
  state.buttons += event.button
  state.x = event.x
  state.y = event.y
  state.windowX = event.windowX
  state.windowY = event.windowY
}

function Scene() {
  const [phase, change] = useState<Phase>('initial')
  const moved = phase === 'moved'
  const ref = useRef<ViewRef>(null)
  const dropRef = useRef<ViewRef>(null)
  useDesktopInteraction(dropRef, {
    tooltip: 'drop target',
    acceptsDrop: true,
    onDragHoverChange(over) { state.drag += over ? '+' : '-' },
    onDrop(event) { state.dropped = event.text ?? '' },
  })
  const attachment = useDesktopInteraction(ref, {
    cursor: 'crosshair',
    tooltip: phase,
    focusable: true,
    showsFocusRing: phase !== 'initial',
    acceptsDrop: phase === 'initial',
    dragSource: phase === 'initial' ? { text: 'payload', files: [] } : undefined,
    onDragStart() { state.drag += 'start' },
    onDragEnd(copied) { state.drag += copied ? 'copy' : 'cancel' },
    onFocusChange: (focused) => { state.focused = focused },
    onKeyDown(event) {
      state.keys += `${phase}:${event.key}:${event.isRepeat ? 'repeat' : 'down'}|`
      return true
    },
    onKeyUp(event) { state.keys += `${phase}:${event.key}:up|` },
    onHoverChange(hovered, x, y) {
      const sign = hovered ? '+' : '-'
      state.hover += sign
      state.hoverPoints += ` ${sign}(${Math.round(x)},${Math.round(y)})`
    },
    onPointerMove() { state.moves++ },
    onSecondaryClick: button,
    onMiddleClick: button,
  })
  const [inner, sibling] = useMemo(() => [0, 1].map(() => {
    const tap = new TapGestureRecognizer()
    tap.onTap = () => { state.taps++ }
    return [tap]
  }), [])
  useEffect(() => {
    if (ref.current && attachment.current) {
      current = { view: ref.current, handle: attachment.current, change }
      state.phase = phase
    }
    return () => { current = undefined }
  }, [phase, attachment])
  return (
    <View layout={{ flex: 1, padding: 16 }}>
      <ScrollView layout={{ flex: 0, height: 110, width: 300 }}>
        <ScrollViewContent layout={{ width: 280, height: 160 }}>
          <View style={phase === 'initial' ? undefined : {
            boxShadow: [{ offsetX: 0, offsetY: 2, blurRadius: 4, spreadDistance: 0, color: '#00000044' }],
          }}>
            <View ref={moved ? null : ref} layout={{ width: 220, height: 100 }}>
              <View gestureRecognizers={inner} layout={{ width: 80, height: 48 }} />
            </View>
          </View>
        </ScrollViewContent>
      </ScrollView>
      <View ref={moved ? ref : phase === 'initial' ? dropRef : null} gestureRecognizers={sibling} layout={{ width: 220, height: 60 }} />
    </View>
  )
}

export const desktopInteractionActions = {
  desktopInteractionOpen() {
    state.phase = ''
    state.focused = false
    state.keys = ''
    state.drag = state.dropped = ''
    child = createDesktopWindow({ title: 'Nitro interaction test', width: 360, height: 260 }, () => <Scene />)
  },
  desktopInteractionFocus() {
    const { handle } = target()
    check(handle.focusable && !handle.showsFocusRing && handle.acceptsDrop, 'initial interaction options')
    mustThrow(() => { handle.cursor = 'copy' }, 'copy cursor')
    check(handle.cursor === 'crosshair', 'unsupported cursor overwrote the active cursor')
    if (handle.isFocused) check(handle.blur(), 'could not clear pointer focus')
    check(!state.focused, 'focus listener did not start unfocused')
    check(handle.focus(), 'programmatic focus failed')
  },
  desktopInteractionEdit() {
    const { handle, change } = target()
    check(handle.isFocused, 'JS does not see focus')
    // WinUI may send key events during the drag. Only measure the keys sent after the update.
    state.keys = ''
    change('edited')
  },
  desktopInteractionBlur() {
    const { handle } = target()
    check(handle.showsFocusRing && !handle.acceptsDrop, 'updated focus or drop options missing')
    check(handle.isFocused && state.focused, 'view or focus listener lost focus before blur')
    check(handle.blur(), 'blur failed')
  },
  desktopInteractionResetPointer() {
    state.moves = state.taps = 0
    state.buttons = state.hover = state.hoverPoints = ''
  },
  desktopInteractionCheckChild() {
    check(!target().handle.isFocused, 'the child tap took focus')
  },
  desktopInteractionMove() {
    const { handle, change } = target()
    check(!handle.isFocused && !handle.blur(), 'blur did not clear focus')
    change('moved')
  },
  desktopInteractionReplace() {
    const { handle, view } = target()
    handle.update({})
    check(handle.tooltip === undefined && handle.cursor === 'default' && !handle.focusable && !handle.focus(),
      'resetting options left the attachment active')
    handle.tooltip = 'stale'
    handle.cursor = 'pointer'
    replacement = attachDesktopInteraction(view, { cursor: 'text', tooltip: 'replacement' })
    handle.detach()
    handle.detach()
  },
  desktopInteractionDetach() {
    replacement?.detach()
    replacement?.detach()
    replacement = undefined
  },
  desktopInteractionCleanup() {
    replacement?.detach()
    replacement = undefined
    child?.destroy()
    child = undefined
    current = undefined
  },
}
