import { Platform } from 'nitro-ui-core'
import { Appearance, type ViewController } from 'nitro-ui-renderer'

/** One JS-side check, read by the native self-test (windows/native/SelfTest.cpp) through `globalThis.nitroWindowsExample`. */
export interface ProbeCheck {
  name: string
  passed: boolean
  detail: string
}

export interface ProbeReport {
  checks: ProbeCheck[]
  /** Every color scheme `Appearance` reported to its listener, in order. */
  appearanceEvents: string[]
  colorScheme: string
}

interface ProbeGlobal {
  nitroWindowsExample?: { report: () => ProbeReport }
}

/**
 * Records what JS observes while the app runs (animation frames, timers, appearance changes) and exposes it to the
 * native self-test. Costs one listener and one frame callback, so it is installed in every build.
 */
export function installSelfTestProbe(controller: ViewController): void {
  const appearanceEvents: string[] = []
  let animationFrames = 0
  let timerFired = false
  Appearance.addOnColorSchemeChangedListener((colorScheme) => {
    appearanceEvents.push(colorScheme)
  })
  const countFrame = () => {
    animationFrames++
    if (animationFrames < 3) requestAnimationFrame(countFrame)
  }
  requestAnimationFrame(countFrame)
  setTimeout(() => {
    timerFired = true
  }, 10)

  const report = (): ProbeReport => {
    const frame = controller.view.getFrame()
    const colorScheme = Appearance.getColorScheme()
    const os = String(Platform.OS)
    return {
      checks: [
        { name: 'Platform.OS is windows', passed: os === 'windows', detail: os },
        { name: 'requestAnimationFrame ticks', passed: animationFrames >= 3, detail: `${animationFrames} frames` },
        { name: 'setTimeout fires', passed: timerFired, detail: String(timerFired) },
        { name: 'Appearance.getColorScheme is light or dark', passed: colorScheme === 'light' || colorScheme === 'dark', detail: colorScheme },
        {
          name: 'root view has the window size',
          passed: frame.width > 0 && frame.height > 0,
          detail: `${frame.width}x${frame.height}`,
        },
      ],
      appearanceEvents: [...appearanceEvents],
      colorScheme: colorScheme,
    }
  }
  ;(globalThis as ProbeGlobal).nitroWindowsExample = { report: report }
}
