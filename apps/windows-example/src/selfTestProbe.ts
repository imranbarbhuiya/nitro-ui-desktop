import { Linking } from 'nitro-links'
import { Platform } from 'nitro-ui-core'
import { isDesktopSupported, isMacOS } from 'nitro-ui-desktop'
import { createElement } from 'react'
import { Appearance, Application, Keyboard, renderRoot, Text, TextInput, View, ViewController, type TextInputRef } from 'nitro-ui-renderer'
import { dismissFirstStateStack, presentFirstStateStack } from './FirstStateStack'
import { checkClipboard, checkDesktop, checkNotifications, checkShell, checkShortcuts, listenForSecondInstance } from './desktopTests'
import { desktopControlActions } from './desktopControlTests'
import { desktopDialogActions } from './desktopDialogTests'
import { desktopInteractionActions } from './desktopInteractionTests'
import { desktopMenuActions } from './desktopMenuTests'
import { desktopPopupActions } from './desktopPopupTests'
import { desktopWindowActions } from './desktopWindowTests'
import { intlChecks, intlTimings } from './intlTests'
import { runNetworkTests, startInFlightNetworking } from './networkTests'
import { runWindowsNetworkChecks, startFetchLifetimes } from './networkTests/windowsChecks'
import { probeActions, probeState } from './probeState'
import { dismissSheetSplit, presentSheetSplit } from './SheetSplit'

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
  /** Linking.openURL outcomes for URLs it must refuse, once `checkLinks` ran. */
  links: LinkOutcome[]
}

/** What Linking.openURL did with a URL: `refused` with its message, or `opened` (a failure for these URLs). */
export interface LinkOutcome {
  url: string
  outcome: 'pending' | 'refused' | 'opened'
  message: string
}

/**
 * URLs Linking.openURL must refuse without opening anything: a file URL (any case; to a path that does not exist, so a
 * regression opens nothing), a shell: URL, a bare name and a search-ms: URL.
 */
const refusedUrls = ['file:///C:/nitro-selftest-missing.exe', 'FILE:///C:/nitro-selftest-missing.exe', 'shell:startup', 'nitro-selftest-missing.exe', 'search-ms:query=nitro']

interface ProbeGlobal {
  nitroWindowsExample?: { report: () => ProbeReport; checkLinks: () => void; act: (name: string, ...args: number[]) => void; state: typeof probeState }
}

/**
 * Records what JS observes while the app runs (animation frames, timers, appearance changes) and exposes it to the
 * native self-test. Costs one listener and one frame callback, so it is installed in every build.
 */
export function installSelfTestProbe(controller: ViewController): void {
  // Counted and passed on: React reports an update it refused (one asked for during a commit) here, not by throwing.
  const consoleError = console.error.bind(console)
  console.error = (...args: unknown[]) => {
    probeState.console.errors++
    probeState.console.lastError = args.map((arg) => (arg instanceof Error ? arg.message : String(arg))).join(' ')
    consoleError(...args)
  }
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
  // Key listeners on the root controller, which the native self-test presses through the window.
  controller.addOnKeyPressedListener('K', [], () => {
    probeState.keys.k++
  })
  controller.addOnKeyPressedListener('k', ['command'], () => {
    probeState.keys.commandK++
  })
  controller.addOnKeyPressedListener('k', ['control', 'alternate'], () => {
    probeState.keys.controlAltK++
  })
  controller.addOnKeyPressedListener('UIKeyInputEscape', [], () => {
    probeState.keys.escape++
  })

  let links: LinkOutcome[] = []
  const checkLinks = (): void => {
    links = refusedUrls.map((url) => ({ url: url, outcome: 'pending', message: '' }))
    for (const entry of links) {
      const refuse = (error: unknown) => {
        entry.outcome = 'refused'
        entry.message = error instanceof Error ? error.message : String(error)
      }
      try {
        Linking.openURL(entry.url).then(() => {
          entry.outcome = 'opened'
        }, refuse)
      } catch (error) {
        refuse(error)
      }
    }
  }

  const report = (): ProbeReport => {
    const frame = controller.view.getFrame()
    const colorScheme = Appearance.getColorScheme()
    const os = String(Platform.OS)
    return {
      checks: [
        { name: 'Platform.OS is windows', passed: os === 'windows', detail: os },
        { name: 'Windows is a desktop platform', passed: isDesktopSupported() && !isMacOS(), detail: os },
        { name: 'requestAnimationFrame ticks', passed: animationFrames >= 3, detail: `${animationFrames} frames` },
        { name: 'setTimeout fires', passed: timerFired, detail: String(timerFired) },
        { name: 'Appearance.getColorScheme is light or dark', passed: colorScheme === 'light' || colorScheme === 'dark', detail: colorScheme },
        {
          name: 'root view has the window size',
          passed: frame.width > 0 && frame.height > 0,
          detail: `${frame.width}x${frame.height}`,
        },
        ...intlChecks(),
        { name: 'Intl: microseconds per call', passed: true, detail: intlTimings() },
      ],
      appearanceEvents: [...appearanceEvents],
      colorScheme: colorScheme,
      links: links.map((entry) => ({ ...entry })),
    }
  }
  probeActions.desktop = checkDesktop
  Object.assign(probeActions, desktopWindowActions, desktopMenuActions, desktopPopupActions, desktopDialogActions, desktopInteractionActions, desktopControlActions)
  probeActions.desktopClipboard = checkClipboard
  probeActions.desktopShortcuts = checkShortcuts
  probeActions.desktopInstance = listenForSecondInstance
  probeActions.desktopNotifications = () => {
    checkNotifications().then(
      () => { probeState.desktop.notifications = 'passed' },
      (error: unknown) => { probeState.desktop.notifications = String(error) },
    )
  }
  probeActions.desktopShell = () => {
    checkShell().then(
      () => { probeState.desktop.shell = 'passed' },
      (error: unknown) => { probeState.desktop.shell = String(error) },
    )
  }
  // Application.reloadRuntime through its JS binding: twice in one call is one reload.
  probeActions.reload = () => {
    Application.reloadRuntime()
  }
  probeActions.reloadTwice = () => {
    Application.reloadRuntime()
    Application.reloadRuntime()
  }
  // Keyboard.dismiss() from JS with no input event behind it (as a timer or a network callback would call it).
  probeActions.dismissKeyboard = () => {
    Keyboard.dismiss().then(
      () => {
        probeState.input.dismissed++
      },
      (error: unknown) => {
        probeState.input.dismissError = String(error)
      },
    )
  }
  // A view controller presented over the root one, and its dismissal, for the reload and the exit to interrupt: each
  // completion counts in `probeState.stack` (and natively, where the self-test reads it after the runtime is gone).
  // It has a self-sizing input of its own: whatever screen is shown at the exit, the dismissal's completion can set its
  // text (dismissOverRoot).
  let overRootInput: TextInputRef | null = null
  probeActions.presentOverRoot = (animated = 1) => {
    const other = new ViewController()
    renderRoot(
      createElement(
        View,
        { layout: { flexDirection: 'column', gap: 8, padding: 12 } },
        createElement(Text, { fontSize: 16 }, 'Presented over the root'),
        createElement(TextInput, {
          ref: (input: TextInputRef | null) => {
            overRootInput = input
          },
          multiline: true,
          placeholder: 'Over the root',
          layout: { height: undefined, padding: 6, borderWidth: 1 },
        }),
      ),
      other,
    )
    controller.present(other, animated !== 0, () => {
      probeState.stack.presentCompletions++
    })
  }
  // With `setTextLines`, the completion also sets that many lines in the presented controller's self-sizing input: at
  // the exit, a layout pass asked for from the teardown itself.
  probeActions.dismissOverRoot = (animated = 1, setTextLines = 0) => {
    controller.dismiss(animated !== 0, () => {
      probeState.stack.dismissCompletions++
      if (setTextLines > 0) overRootInput?.setText(Array.from({ length: setTextLines }, (_, index) => String(index + 1)).join('\n'))
    })
  }
  // A stack whose first state has its modal screen over the home screen: deep-linked (1) or restored (2).
  probeActions.stackFirstState = (mode = 1) => {
    presentFirstStateStack(controller, mode)
  }
  probeActions.stackFirstStateClose = () => {
    dismissFirstStateStack()
  }
  // A split navigator in a presented controller, its inspector in a sheet over it.
  probeActions.sheetSplit = () => {
    presentSheetSplit(controller)
  }
  probeActions.sheetSplitClose = () => {
    dismissSheetSplit()
  }
  // A frame callback and a timer each cancel another that is due with them, and an interval falls due many times, all
  // while JS is busy: the UI thread has the calls queued by the time it is free.
  probeActions.timersWhileBusy = () => {
    const timers = probeState.timers
    requestAnimationFrame(() => cancelAnimationFrame(frame))
    const frame = requestAnimationFrame(() => {
      timers.cancelledFrames++
    })
    setTimeout(() => clearTimeout(timeout), 10)
    const timeout = setTimeout(() => {
      timers.cancelledTimeouts++
    }, 100)
    const interval = setInterval(() => {
      timers.intervals++
    }, 5)
    setTimeout(() => {
      clearInterval(interval)
      // Once a frame has run too.
      requestAnimationFrame(() => requestAnimationFrame(() => {
        timers.finished = true
      }))
    }, 250)
    const until = Date.now() + 300
    while (Date.now() < until) {
      // Busy.
    }
  }
  // The networking suite against the test server's ports, and work left open for a reload or the exit to cancel.
  probeActions.networkTests = (port = 0, rawHeadersPort = 0) => {
    runNetworkTests(port, rawHeadersPort)
  }
  probeActions.networkInFlight = (port = 0, rawHeadersPort = 0, tag = 0) => {
    startInFlightNetworking(port, rawHeadersPort, tag)
  }
  probeActions.networkWindowsChecks = (port = 0, rawHeadersPort = 0) => {
    runWindowsNetworkChecks(port, rawHeadersPort)
  }
  probeActions.networkLifetimes = (port = 0, rawHeadersPort = 0) => {
    startFetchLifetimes(port, rawHeadersPort, 'lifetime-endless')
  }
  const act = (name: string, ...args: number[]): void => {
    const action = probeActions[name]
    if (action === undefined) {
      throw new Error(`No probe action "${name}" is registered: is its screen shown?`)
    }
    action(...args)
  }
  ;(globalThis as ProbeGlobal).nitroWindowsExample = { report: report, checkLinks: checkLinks, act: act, state: probeState }
}
