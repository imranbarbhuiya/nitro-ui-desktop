import { useEffect, useMemo, useRef, useState } from 'react'
import { AnimationCurve, type Animator, TapGestureRecognizer, Text, View, type ViewRef } from 'nitro-ui-renderer'
import { probeActions, probeState } from './probeState'
import { useExampleTheme } from './theme'

/** A tappable chip that calls the latest `onPress`. */
function Action({ label, onPress }: { label: string; onPress: () => void }) {
  const theme = useExampleTheme()
  const handler = useRef(onPress)
  handler.current = onPress
  const gestures = useMemo(() => {
    const tap = new TapGestureRecognizer()
    tap.onTap = () => handler.current()
    return [tap]
  }, [])
  return (
    <View style={{ background: theme.chip, cornerRadius: 8 }} layout={{ paddingVertical: 8, paddingHorizontal: 12 }} gestureRecognizers={gestures}>
      <Text fontSize={13} fontWeight="semibold" color={theme.textStrong}>
        {label}
      </Text>
    </View>
  )
}

/**
 * A box that `View.animate` fades and `View.animateSpring` moves and grows, with buttons that pause, resume and stop the
 * latest animator, remove the box mid-animation, and run a callback that throws. The label shows the model values,
 * which take their new values as soon as an animation starts.
 */
export function MotionScreen() {
  const theme = useExampleTheme()
  const boxRef = useRef<ViewRef | null>(null)
  const animator = useRef<Animator | null>(null)
  const faded = useRef(false)
  const moved = useRef(false)
  const spun = useRef(false)
  const [boxShown, setBoxShown] = useState(true)
  const [values, setValues] = useState('opacity 1.00, x 0, scale 1.00, rotation 0')

  /** Copies the box's model values to the label and the probe. */
  const report = () => {
    const box = boxRef.current
    if (box == null) {
      return
    }
    const motion = probeState.motion
    motion.opacity = box.opacity
    motion.x = box.translation.x
    motion.scale = box.scale.x
    motion.rotation = box.rotation
    setValues(`opacity ${box.opacity.toFixed(2)}, x ${box.translation.x.toFixed(0)}, scale ${box.scale.x.toFixed(2)}, rotation ${box.rotation.toFixed(0)}`)
  }

  // A box shown again is a new view, with the default values.
  useEffect(() => {
    if (boxShown) {
      faded.current = false
      moved.current = false
      spun.current = false
      report()
    }
  }, [boxShown])

  const fade = (duration: number, delay?: number) => {
    const box = boxRef.current
    if (box == null) {
      return
    }
    faded.current = !faded.current
    const target = faded.current ? 0.25 : 1
    const next = box.animate(duration, AnimationCurve.EaseInOut, () => {
      box.opacity = target
      report()
    })
    next.startAnimation(delay)
    animator.current = next
    report()
  }

  const spring = (duration = 0.8) => {
    const box = boxRef.current
    if (box == null) {
      return
    }
    moved.current = !moved.current
    const next = box.animateSpring(duration, 0.5, () => {
      box.setTranslation(moved.current ? 160 : 0, 0, 0)
      box.setScale(moved.current ? 1.25 : 1, moved.current ? 1.25 : 1, 1)
    })
    next.startAnimation()
    animator.current = next
    report()
  }

  const spinThrowing = () => {
    const box = boxRef.current
    if (box == null) {
      return
    }
    spun.current = !spun.current
    const next = box.animate(0.4, AnimationCurve.Linear, () => {
      box.setRotation(spun.current ? 45 : 0)
      throw new Error('The spin callback throws on purpose: the rotation still animates.')
    })
    next.startAnimation()
    animator.current = next
    report()
  }

  const stop = (keepPosition: boolean) => {
    animator.current?.stopAnimation(keepPosition)
    report()
  }

  /** A 2 s fade whose animations callback stops its own animator: the fade applies at once, or with `keepPosition` not at all. */
  const stopInside = (keepPosition: boolean) => {
    const box = boxRef.current
    if (box == null) {
      return
    }
    const target = faded.current ? 1 : 0.25
    const next = box.animate(2, AnimationCurve.Linear, () => {
      box.opacity = target
      next.stopAnimation(keepPosition)
    })
    next.startAnimation()
    animator.current = next
    if (!keepPosition) {
      faded.current = !faded.current
    }
    report()
  }

  // What the buttons do, for the native self-test: pausing or stopping a run partway through UI Automation can land late on a slow machine.
  probeActions.motionFade = (duration, delay) => fade(duration, delay)
  probeActions.motionSpring = (duration) => spring(duration)
  // A linear spin to `degrees` that does not throw, to see the box at the moment its run completes.
  probeActions.motionSpinTo = (duration, degrees) => {
    const box = boxRef.current
    if (box == null) {
      return
    }
    const next = box.animate(duration, AnimationCurve.Linear, () => {
      box.setRotation(degrees)
    })
    next.startAnimation()
    animator.current = next
    report()
  }
  probeActions.motionPause = () => animator.current?.pauseAnimation()
  probeActions.motionResume = () => animator.current?.startAnimation()
  probeActions.motionStop = (keepPosition) => stop(keepPosition !== 0)
  probeActions.motionStopInside = (keepPosition) => stopInside(keepPosition !== 0)
  useEffect(
    () => () => {
      for (const name of ['motionFade', 'motionSpring', 'motionSpinTo', 'motionPause', 'motionResume', 'motionStop', 'motionStopInside']) {
        delete probeActions[name]
      }
    },
    [],
  )

  return (
    <View style={{ background: theme.canvas }} layout={{ flex: 1, flexDirection: 'column', padding: 24, gap: 12 }}>
      <View style={{ background: theme.card, cornerRadius: 12, borderColor: theme.border }} layout={{ height: 150, padding: 16, gap: 8, borderWidth: 1 }}>
        <Text fontSize={13} color={theme.textMuted}>
          {values}
        </Text>
        {boxShown ? (
          <View ref={boxRef} style={{ background: '#0ea5e9', cornerRadius: 12 }} layout={{ width: 96, height: 72, justifyContent: 'center', alignItems: 'center' }}>
            <Text fontSize={13} fontWeight="semibold" color="#ffffff">
              Motion box
            </Text>
          </View>
        ) : null}
      </View>
      <View layout={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        <Action label="Fade" onPress={() => fade(0.6)} />
        <Action label="Fade later" onPress={() => fade(0.6, 0.4)} />
        <Action label="Spring" onPress={() => spring()} />
        <Action label="Spin (throws)" onPress={spinThrowing} />
        <Action label="Pause" onPress={() => animator.current?.pauseAnimation()} />
        <Action label="Resume" onPress={() => animator.current?.startAnimation()} />
        <Action label="Stop here" onPress={() => stop(true)} />
        <Action label="Finish now" onPress={() => stop(false)} />
        <Action label={boxShown ? 'Remove box' : 'Show box'} onPress={() => setBoxShown((shown) => !shown)} />
        <Action label="Slow fade" onPress={() => fade(30)} />
      </View>
    </View>
  )
}
