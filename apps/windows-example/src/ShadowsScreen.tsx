import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react'
import { AnimationCurve, TapGestureRecognizer, Text, TextInput, View, type ViewRef } from 'nitro-ui-renderer'
import { probeActions, probeState } from './probeState'
import { useExampleTheme } from './theme'

const black = '#000000'

/** A `boxShadow` entry, as the View style takes it. */
type BoxShadow = { offsetX: number; offsetY: number; blurRadius?: number; spreadDistance?: number; color: string; inset?: boolean }

/**
 * A fixture for the self-test's pixel checks: a box on white with its tag under it. The self-test finds the tag's label
 * and reads the box (the column's first child) from the composed window.
 */
function Fixture({ tag, pad = 0, children }: { tag: string; pad?: number; children: ReactNode }) {
  return (
    <View layout={{ flexDirection: 'column', alignItems: 'center', gap: 28 + pad, padding: pad }}>
      {children}
      <Text fontSize={10} color="#475569">
        {tag}
      </Text>
    </View>
  )
}

/**
 * Box shadows: fixtures on white that the self-test samples, then the macOS example's card (VisualsAnimScreen: soft,
 * multiple with spread, inset, and on a translucent background). The fixtures: a child pressed while its parent gets
 * its first shadow, a blur's falloff, an offset, a spread around rounded corners, an inset shadow under a child, a
 * shadow outside a clipping view, the box's own area left clear, a shadow added to a view that already has children,
 * which of two shadows is in front, masked corners, a sharp spread with no fill (its edges on the pixel grid at any
 * display scale), an opaque fill's rounded corner over its spread, a view turned and scaled as a pressed card is, a
 * shadow moved clear of a view with no fill, a pill's shadow (`rounded-full`: the spread grows the radius as set, then
 * the shadow caps it), a border with outset and inset shadows, an inset shadow's blur and offset, a text input focused
 * while its parent gets its first shadow, and a view with no width and a spread. Probe actions resize, re-round, clear,
 * add and unmount them, change several things at once, turn the turned view back (animated), move it by half a pixel,
 * show a shadow with a blur radius of 600 (its bitmap past the size limit) and one with a spread of 9999, two equal
 * cards and then change one, a card drawn while drawing fails, and drive a live resize of a large card with a soft
 * shadow, a step a frame.
 */
export function ShadowsScreen() {
  const theme = useExampleTheme()
  const [blurWidth, setBlurWidth] = useState(60)
  const [spreadRadius, setSpreadRadius] = useState(10)
  const [offsetShadows, setOffsetShadows] = useState<BoxShadow[]>([{ offsetX: 10, offsetY: 0, blurRadius: 0, spreadDistance: 0, color: black }])
  const [lateShadows, setLateShadows] = useState<BoxShadow[] | undefined>(undefined)
  const [fixturesShown, setFixturesShown] = useState(true)
  const [pressShadows, setPressShadows] = useState<BoxShadow[] | undefined>(undefined)
  const [focusShadows, setFocusShadows] = useState<BoxShadow[] | undefined>(undefined)
  const [dragShown, setDragShown] = useState(false)
  const [dragWidth, setDragWidth] = useState(900)
  const [hugeShown, setHugeShown] = useState(false)
  const [spotShown, setSpotShown] = useState(false)
  // Two equal cards (0: hidden, 1: shown, 2: the second one's shadow changed), and a card drawn while drawing fails.
  const [twins, setTwins] = useState(0)
  const [failRadius, setFailRadius] = useState(-1)
  // Moves the fixtures down and right by whole points without changing their width (so they wrap the same). The layout
  // rounds each fixture to whole points on its own: 0 to 3 points put sh:drop at every quarter of a pixel at a display
  // scale of 1.25, and at 0, 1/2 and 3/4 at 1.75.
  const [shift, setShift] = useState(0)
  // The offset of sh:snap's and sh:inset's shadows (both axes): a sharp shadow keeps its size at any offset.
  const [nudge, setNudge] = useState(0)
  useEffect(() => {
    probeState.shadows.shift = shift
  }, [shift])
  const turnRef = useRef<ViewRef | null>(null)
  const [blurHeight, setBlurHeight] = useState(40)
  const [opaque, setOpaque] = useState<{ background: string; radius: number; border: number; shadows: BoxShadow[] }>({
    background: '#1d2c49',
    radius: 14,
    border: 0,
    shadows: [{ offsetX: 0, offsetY: 0, blurRadius: 0, spreadDistance: 4, color: black }],
  })
  const pressGestures = useMemo(() => {
    const tap = new TapGestureRecognizer()
    tap.onTap = () => {
      probeState.shadows.pressTaps++
    }
    return [tap]
  }, [])

  useEffect(() => {
    probeActions.shadowsResize = (width = 100) => setBlurWidth(width)
    probeActions.shadowsRadius = (radius = 2) => setSpreadRadius(radius)
    probeActions.shadowsShift = (points = 0) => setShift(points)
    probeActions.shadowsOffset = (points = 0) => setNudge(points)
    probeActions.shadowsClear = () => setOffsetShadows([])
    probeActions.shadowsAddLate = () => setLateShadows([{ offsetX: 0, offsetY: 0, blurRadius: 0, spreadDistance: 4, color: black }])
    probeActions.shadowsUnmount = () => setFixturesShown(false)
    probeActions.shadowsPressAdd = () => setPressShadows([{ offsetX: 0, offsetY: 0, blurRadius: 0, spreadDistance: 4, color: black }])
    probeActions.shadowsFocusAdd = () => setFocusShadows([{ offsetX: 0, offsetY: 0, blurRadius: 0, spreadDistance: 4, color: black }])
    // A live resize: the large card's width grows by `step` points a frame for `frames` frames, as a window being
    // dragged larger resizes a view that fills it.
    probeActions.shadowsDragShow = () => {
      setDragWidth(900)
      setDragShown(true)
    }
    probeActions.shadowsDragRun = (frames = 60, step = 5) => {
      probeState.shadows.dragFrames = 0
      probeState.shadows.dragDone = false
      let start = 0
      const advance = (time: number) => {
        if (start === 0) start = time
        const frame = ++probeState.shadows.dragFrames
        setDragWidth(900 + step * frame)
        if (frame < frames) {
          requestAnimationFrame(advance)
        } else {
          probeState.shadows.dragMs = time - start
          probeState.shadows.dragDone = true
        }
      }
      requestAnimationFrame(advance)
    }
    probeActions.shadowsDragHide = () => setDragShown(false)
    probeActions.shadowsHugeShow = () => setHugeShown(true)
    probeActions.shadowsHugeHide = () => setHugeShown(false)
    probeActions.shadowsSpotShow = () => setSpotShown(true)
    probeActions.shadowsSpotHide = () => setSpotShown(false)
    probeActions.shadowsBlurHeight = (height = 46) => setBlurHeight(height)
    probeActions.shadowsTwins = (state = 1) => setTwins(state)
    // The card drawn while drawing fails, with a corner radius (-1 hides it).
    probeActions.shadowsFail = (radius = 0) => setFailRadius(radius)
    // Animates sh:turn back to upright and full size, or turns it again at once.
    probeActions.shadowsTurnBack = (duration = 0.8) => {
      const view = turnRef.current
      view
        ?.animate(duration, AnimationCurve.Linear, () => {
          view.setRotation(0)
          view.setScale(1, 1, 1)
        })
        .startAnimation()
    }
    // Moves sh:turn by part of a pixel, or back.
    probeActions.shadowsNudge = (by = 0.5) => turnRef.current?.setTranslation(by, by, 0)
    probeActions.shadowsTurn = () => {
      turnRef.current?.setRotation(5)
      turnRef.current?.setScale(0.97, 0.97, 1)
    }
    // Several of what the shadows depend on in one update: a translucent fill, a radius, a border and the list.
    probeActions.shadowsMany = () =>
      setOpaque({ background: '#1d2c4980', radius: 20, border: 2, shadows: [{ offsetX: 0, offsetY: 0, blurRadius: 0, spreadDistance: 6, color: black }] })
    return () => {
      for (const name of [
        'shadowsResize',
        'shadowsRadius',
        'shadowsClear',
        'shadowsAddLate',
        'shadowsUnmount',
        'shadowsPressAdd',
        'shadowsFocusAdd',
        'shadowsDragShow',
        'shadowsDragRun',
        'shadowsDragHide',
        'shadowsHugeShow',
        'shadowsHugeHide',
        'shadowsSpotShow',
        'shadowsSpotHide',
        'shadowsBlurHeight',
        'shadowsTwins',
        'shadowsFail',
        'shadowsTurnBack',
        'shadowsTurn',
        'shadowsNudge',
        'shadowsMany',
        'shadowsShift',
        'shadowsOffset',
      ]) {
        delete probeActions[name]
      }
    }
  }, [])

  return (
    <View style={{ background: theme.canvas }} layout={{ flex: 1, padding: 20, gap: 14 }}>
      {/* The fixtures first: the self-test samples them in the window as earlier steps leave it, which may be shorter. */}
      {fixturesShown && (
        <View
          style={{ background: '#ffffff' }}
          layout={{ flexDirection: 'row', flexWrap: 'wrap', paddingLeft: 30 + shift, paddingRight: 30 - shift, paddingTop: 24 + shift, paddingBottom: 24 - shift, gap: 44 }}
        >
          {/* First, near the top of the window: the self-test presses it with the real pointer. */}
          <Fixture tag="sh:press">
            <View style={{ background: '#ffffff', boxShadow: pressShadows }} layout={{ width: 60, height: 40 }}>
              <View style={{ background: '#00c000' }} layout={{ position: 'absolute', left: 10, top: 8, width: 40, height: 24 }} gestureRecognizers={pressGestures} />
            </View>
          </Fixture>
          <Fixture tag="sh:blur">
            <View
              style={{ background: '#ffffff', boxShadow: [{ offsetX: 0, offsetY: 0, blurRadius: 8, spreadDistance: 0, color: black }] }}
              layout={{ width: blurWidth, height: blurHeight }}
            />
          </Fixture>
          <Fixture tag="sh:offset">
            <View style={{ background: '#ffffff', boxShadow: offsetShadows }} layout={{ width: 60, height: 40 }} />
          </Fixture>
          <Fixture tag="sh:spread">
            <View
              style={{ background: '#ffffff', cornerRadius: spreadRadius, boxShadow: [{ offsetX: 0, offsetY: 0, blurRadius: 0, spreadDistance: 6, color: black }] }}
              layout={{ width: 60, height: 40 }}
            />
          </Fixture>
          <Fixture tag="sh:inset">
            <View
              style={{ background: '#ffffff', boxShadow: [{ offsetX: nudge, offsetY: nudge, blurRadius: 0, spreadDistance: 5, color: black, inset: true }] }}
              layout={{ width: 60, height: 40 }}
            >
              <View style={{ background: '#00c000' }} layout={{ position: 'absolute', left: 0, top: 0, width: 10, height: 10 }} />
            </View>
          </Fixture>
          <Fixture tag="sh:clip">
            <View
              style={{ background: '#ffffff', boxShadow: [{ offsetX: 0, offsetY: 0, blurRadius: 0, spreadDistance: 4, color: black }] }}
              layout={{ width: 60, height: 40, overflow: 'hidden' }}
            >
              <View style={{ background: '#ff0000' }} layout={{ position: 'absolute', left: 40, top: 15, width: 100, height: 10 }} />
            </View>
          </Fixture>
          <Fixture tag="sh:clear">
            <View style={{ boxShadow: [{ offsetX: 6, offsetY: 6, blurRadius: 0, spreadDistance: 0, color: black }] }} layout={{ width: 60, height: 40 }} />
          </Fixture>
          <Fixture tag="sh:late">
            <View style={{ background: '#ffffff', boxShadow: lateShadows }} layout={{ width: 60, height: 40 }}>
              <View style={{ background: '#00c000' }} layout={{ position: 'absolute', left: 0, top: 0, width: 10, height: 10 }} />
            </View>
          </Fixture>
          <Fixture tag="sh:front">
            <View
              style={{
                background: '#ffffff',
                boxShadow: [
                  { offsetX: 8, offsetY: 0, blurRadius: 0, spreadDistance: 0, color: '#ff0000' },
                  { offsetX: 14, offsetY: 0, blurRadius: 0, spreadDistance: 0, color: '#0000ff' },
                ],
              }}
              layout={{ width: 60, height: 40 }}
            />
          </Fixture>
          <Fixture tag="sh:masked">
            <View
              style={{
                background: '#ffffff',
                cornerRadius: 14,
                maskedCorners: ['topLeft'],
                boxShadow: [{ offsetX: 0, offsetY: 0, blurRadius: 0, spreadDistance: 6, color: black }],
              }}
              layout={{ width: 60, height: 40 }}
            />
          </Fixture>
          <Fixture tag="sh:snap">
            <View style={{ cornerRadius: 8, boxShadow: [{ offsetX: nudge, offsetY: nudge, blurRadius: 0, spreadDistance: 2, color: black }] }} layout={{ width: 60, height: 40 }} />
          </Fixture>
          <Fixture tag="sh:opaque">
            <View
              style={{ background: opaque.background, cornerRadius: opaque.radius, borderColor: '#0000ff', boxShadow: opaque.shadows }}
              layout={{ width: 60, height: 40, borderWidth: opaque.border }}
            />
          </Fixture>
          <Fixture tag="sh:turn">
            <View
              ref={(view) => {
                // Turned and shrunk as a pressed card is: its shadow is drawn transformed.
                turnRef.current = view
                view?.setRotation(5)
                view?.setScale(0.97, 0.97, 1)
              }}
              style={{ background: '#ffffff', cornerRadius: 10, boxShadow: [{ offsetX: 0, offsetY: 0, blurRadius: 0, spreadDistance: 6, color: black }] }}
              layout={{ width: 60, height: 40 }}
            />
          </Fixture>
          <Fixture tag="sh:drop">
            <View style={{ boxShadow: [{ offsetX: 0, offsetY: 22, blurRadius: 0, spreadDistance: 0, color: black }] }} layout={{ width: 20, height: 2 }} />
          </Fixture>
          <Fixture tag="sh:pill" pad={34}>
            <View
              style={{ background: '#ffffff', cornerRadius: 9999, boxShadow: [{ offsetX: 0, offsetY: 0, blurRadius: 0, spreadDistance: 30, color: black }] }}
              layout={{ width: 120, height: 12 }}
            />
          </Fixture>
          <Fixture tag="sh:border">
            <View
              style={{
                background: '#ffffff',
                borderColor: '#0000ff',
                boxShadow: [
                  { offsetX: 0, offsetY: 0, blurRadius: 0, spreadDistance: 4, color: black },
                  { offsetX: 0, offsetY: 0, blurRadius: 0, spreadDistance: 4, color: black, inset: true },
                ],
              }}
              layout={{ width: 60, height: 40, borderWidth: 4 }}
            />
          </Fixture>
          <Fixture tag="sh:insetblur">
            <View
              style={{ background: '#ffffff', boxShadow: [{ offsetX: 6, offsetY: 0, blurRadius: 8, spreadDistance: 0, color: black, inset: true }] }}
              layout={{ width: 60, height: 40 }}
            />
          </Fixture>
          <Fixture tag="sh:focus">
            <View style={{ background: '#ffffff', boxShadow: focusShadows }} layout={{ width: 140, height: 40, padding: 4 }}>
              <TextInput placeholder="sh:focus input" style={{ background: '#ffffff' }} layout={{ flex: 1 }} />
            </View>
          </Fixture>
          <Fixture tag="sh:zero">
            <View
              style={{ background: '#ffffff', boxShadow: [{ offsetX: 0, offsetY: 0, blurRadius: 0, spreadDistance: 10, color: black }] }}
              layout={{ width: 0, height: 40 }}
            />
          </Fixture>
        </View>
      )}
      <View style={{ background: theme.card, cornerRadius: 12, borderColor: theme.border }} layout={{ padding: 14, gap: 12, borderWidth: 1 }}>
        <Text fontSize={16} fontWeight="bold" color={theme.textStrong}>
          Box Shadows (Outset, Spread, Inset & Multi-Shadow)
        </Text>
        <View layout={{ flexDirection: 'row', gap: 24, paddingVertical: 8, paddingHorizontal: 10 }}>
          <View
            style={{
              background: theme.card,
              cornerRadius: 14,
              boxShadow: [{ offsetX: 0, offsetY: 8, blurRadius: 16, spreadDistance: 0, color: '#1e3a8a44' }],
            }}
            layout={{ width: 120, height: 64, justifyContent: 'center', alignItems: 'center' }}
          >
            <Text fontSize={12} fontWeight="semibold" color={theme.textStrong}>
              Outset Soft
            </Text>
          </View>
          <View
            style={{
              background: '#eff6ff',
              cornerRadius: 14,
              boxShadow: [
                { offsetX: 0, offsetY: 4, blurRadius: 10, spreadDistance: 3, color: '#2563eb44' },
                { offsetX: 0, offsetY: 1, blurRadius: 3, spreadDistance: 0, color: '#00000033' },
              ],
            }}
            layout={{ width: 120, height: 64, justifyContent: 'center', alignItems: 'center' }}
          >
            <Text fontSize={12} fontWeight="semibold" color="#1e40af">
              Multi + Spread
            </Text>
          </View>
          <View
            style={{
              background: theme.chip,
              cornerRadius: 14,
              borderColor: theme.border,
              boxShadow: [{ offsetX: 0, offsetY: 3, blurRadius: 8, spreadDistance: 0, color: '#0f172a55', inset: true }],
            }}
            layout={{ width: 120, height: 64, justifyContent: 'center', alignItems: 'center', borderWidth: 1 }}
          >
            <Text fontSize={12} fontWeight="semibold" color={theme.textSecondary}>
              Inset Shadow
            </Text>
          </View>
          <View
            style={{
              background: theme.isDark ? '#1e293b99' : '#ffffff99',
              cornerRadius: 14,
              borderColor: '#94a3b8',
              boxShadow: [{ offsetX: 0, offsetY: 6, blurRadius: 12, spreadDistance: 2, color: '#0f172a44' }],
            }}
            layout={{ width: 132, height: 64, justifyContent: 'center', alignItems: 'center', borderWidth: 1 }}
          >
            <Text fontSize={12} fontWeight="semibold" color={theme.textStrong}>
              Translucent
            </Text>
          </View>
        </View>
      </View>
      {hugeShown && (
        // Over the screen on white: a large opaque box whose blur radius of 600 (a Gaussian of standard deviation 300,
        // past Direct2D's largest) is drawn in two passes, with a sharp red shadow beside it. Tall enough that its bitmap
        // is drawn at a lower density, to stay under 8 Mi pixels.
        <View style={{ background: '#ffffff' }} layout={{ position: 'absolute', left: 0, top: 0, width: 3000, height: 3000, alignItems: 'flex-start', paddingLeft: 260, paddingTop: 120 }}>
          <Fixture tag="sh:huge">
            <View
              style={{
                background: black,
                boxShadow: [
                  { offsetX: 12, offsetY: 0, blurRadius: 0, spreadDistance: 0, color: '#ff0000' },
                  { offsetX: 0, offsetY: 0, blurRadius: 600, spreadDistance: 0, color: black },
                ],
              }}
              layout={{ width: 300, height: 1400 }}
            />
          </Fixture>
        </View>
      )}
      {(twins > 0 || failRadius >= 0) && (
        <View style={{ background: '#ffffff' }} layout={{ position: 'absolute', left: 0, top: 0, width: 3000, height: 3000, alignItems: 'flex-start', paddingLeft: 100, paddingTop: 100 }}>
          <View layout={{ flexDirection: 'row', gap: 40 }}>
            {twins > 0 && (
              <Fixture tag="sh:twinA">
                <View style={{ background: '#ffffff', cornerRadius: 6, boxShadow: [{ offsetX: 0, offsetY: 0, blurRadius: 0, spreadDistance: 3, color: '#202020' }] }} layout={{ width: 70, height: 40 }} />
              </Fixture>
            )}
            {twins > 0 && (
              <Fixture tag="sh:twinB">
                <View
                  style={{ background: '#ffffff', cornerRadius: 6, boxShadow: [{ offsetX: 0, offsetY: 0, blurRadius: 0, spreadDistance: 3, color: twins === 2 ? '#c00000' : '#202020' }] }}
                  layout={{ width: 70, height: 40 }}
                />
              </Fixture>
            )}
            {failRadius >= 0 && (
              <Fixture tag="sh:fail">
                <View style={{ background: '#ffffff', cornerRadius: failRadius, boxShadow: [{ offsetX: 0, offsetY: 0, blurRadius: 0, spreadDistance: 3, color: '#303030' }] }} layout={{ width: 70, height: 40 }} />
              </Fixture>
            )}
          </View>
        </View>
      )}
      {spotShown && (
        // A spotlight: a clear rounded hole whose spread of 9999 dims everything around it.
        <View style={{ background: '#ffffff' }} layout={{ position: 'absolute', left: 0, top: 0, width: 3000, height: 3000, alignItems: 'flex-start', paddingLeft: 300, paddingTop: 200 }}>
          <Fixture tag="sh:spot">
            <View style={{ cornerRadius: 12, boxShadow: [{ offsetX: 0, offsetY: 0, blurRadius: 0, spreadDistance: 9999, color: '#00000099' }] }} layout={{ width: 80, height: 50 }} />
          </Fixture>
        </View>
      )}
      {dragShown && (
        <View
          style={{ background: '#ffffff', cornerRadius: 16, boxShadow: [{ offsetX: 0, offsetY: 20, blurRadius: 60, spreadDistance: 0, color: '#0f172a66' }] }}
          layout={{ position: 'absolute', left: 30, top: 30, width: dragWidth, height: 700 }}
        >
          <Text fontSize={10} color="#475569">
            sh:drag
          </Text>
        </View>
      )}
    </View>
  )
}
