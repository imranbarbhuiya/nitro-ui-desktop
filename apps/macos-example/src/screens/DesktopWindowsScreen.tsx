import { useEffect, useMemo, useRef, useState } from 'react'
import {
  createDesktopWindow,
  DesktopWindowManager,
  type DesktopWindow,
  type LastWindowClosePolicy,
} from 'nitro-ui-desktop'
import { TapGestureRecognizer, Text, View, type ViewRef } from 'nitro-ui-renderer'
import { TextButton } from '../TextButton'
import { useExampleTheme } from '../theme'

/** Child windows stay open while another tab shows, so they outlive the screen that opened them. */
let openWindows: DesktopWindow[] = []
/** Set by the mounted screen. */
let onWindowClosed: ((status: string) => void) | undefined

function trackWindow(win: DesktopWindow, closedStatus: string): void {
  openWindows.push(win)
  win.onClose(() => {
    openWindows = openWindows.filter((item) => item !== win)
    onWindowClosed?.(closedStatus)
  })
}

function ChildWindowContent({
  windowTitle,
  desktopWindow,
  hasDragRegion,
}: {
  windowTitle: string
  desktopWindow: DesktopWindow
  hasDragRegion: boolean
}) {
  const theme = useExampleTheme()
  const [clicks, setClicks] = useState(0)
  const [blockClose, setBlockClose] = useState(false)
  const dragBarRef = useRef<ViewRef | null>(null)

  useEffect(() => {
    desktopWindow.setShouldCloseHandler(() => !blockClose)
    return () => {
      desktopWindow.setShouldCloseHandler(undefined)
    }
  }, [desktopWindow, blockClose])

  useEffect(() => {
    if (!hasDragRegion || dragBarRef.current === null) return
    const sub = desktopWindow.addDragRegion(dragBarRef.current)
    return () => {
      sub.remove()
    }
  }, [desktopWindow, hasDragRegion])

  const incTap = useMemo(() => {
    const g = new TapGestureRecognizer()
    g.onTap = () => {
      setClicks((c) => c + 1)
    }
    return [g]
  }, [])

  const toggleBlockTap = useMemo(() => {
    const g = new TapGestureRecognizer()
    g.onTap = () => {
      setBlockClose((prev) => !prev)
    }
    return [g]
  }, [])

  const closeTap = useMemo(() => {
    const g = new TapGestureRecognizer()
    g.onTap = () => {
      desktopWindow.close()
    }
    return [g]
  }, [desktopWindow])

  return (
    <View layout={{ flex: 1, padding: 16, gap: 12 }}>
      {hasDragRegion ? (
        <View
          ref={dragBarRef}
          style={{ background: '#1e293b22', cornerRadius: 8 }}
          layout={{ height: 34, justifyContent: 'center', alignItems: 'center' }}
        >
          <Text fontSize={12} fontWeight="semibold" color={theme.textStrong}>
            Drag Here (Custom Title Bar Drag Region)
          </Text>
        </View>
      ) : null}
      <Text fontSize={16} fontWeight="bold" color={theme.textStrong}>
        {windowTitle}
      </Text>
      <Text fontSize={13} color={theme.textSecondary}>
        {`Independent React Root | Clicks: ${clicks} | Close Blocked: ${String(blockClose)}`}
      </Text>
      <View layout={{ flexDirection: 'row', gap: 8 }}>
        <TextButton label="Increment Child" color="#2563eb" gestures={incTap} />
        <TextButton label={blockClose ? 'Unblock Close' : 'Block Close'} color={blockClose ? '#d97706' : '#475569'} gestures={toggleBlockTap} />
        <TextButton label="Close Window" color="#dc2626" gestures={closeTap} />
      </View>
    </View>
  )
}

export function DesktopWindowsScreen() {
  const theme = useExampleTheme()
  const [openCount, setOpenCount] = useState(() => openWindows.length)
  const [policy, setPolicy] = useState<LastWindowClosePolicy>(() =>
    DesktopWindowManager.getLastWindowClosePolicy(),
  )
  const [status, setStatus] = useState('Ready')

  const report = (nextStatus: string) => {
    setStatus(nextStatus)
    setOpenCount(openWindows.length)
  }

  useEffect(() => {
    onWindowClosed = report
    return () => {
      onWindowClosed = undefined
    }
  }, [])

  const openStandardTap = useMemo(() => {
    const g = new TapGestureRecognizer()
    g.onTap = () => {
      const idx = openWindows.length + 1
      const win = createDesktopWindow(
        {
          title: `Secondary Window #${idx}`,
          width: 420,
          height: 240,
          minWidth: 300,
          minHeight: 180,
          frameAutosaveName: 'NitroDesktopExampleSecondary',
        },
        (w) => (
          <ChildWindowContent
            windowTitle={`Secondary Window #${idx}`}
            desktopWindow={w}
            hasDragRegion={false}
          />
        ),
      )
      trackWindow(win, `Closed Secondary Window #${idx}`)
      report(`Opened Secondary Window #${idx}`)
    }
    return [g]
  }, [])

  const openVibrantTap = useMemo(() => {
    const g = new TapGestureRecognizer()
    g.onTap = () => {
      const win = createDesktopWindow(
        {
          title: 'Vibrant Frameless Window',
          width: 420,
          height: 240,
          alwaysOnTop: true,
          titleBarStyle: 'hiddenInset',
          vibrancy: 'sidebar',
        },
        (w) => (
          <ChildWindowContent
            windowTitle="Vibrant Sidebar + Drag Region"
            desktopWindow={w}
            hasDragRegion={true}
          />
        ),
      )
      trackWindow(win, 'Closed Vibrant Window')
      report('Opened Vibrant Always-on-Top Window')
    }
    return [g]
  }, [])

  const closeAllTap = useMemo(() => {
    const g = new TapGestureRecognizer()
    g.onTap = () => {
      const windows = openWindows
      for (const win of windows) {
        win.destroy()
      }
      report(`Destroyed ${windows.length} child window(s)`)
    }
    return [g]
  }, [])

  const togglePolicyTap = useMemo(() => {
    const g = new TapGestureRecognizer()
    g.onTap = () => {
      const next: LastWindowClosePolicy = policy === 'keepRunning' ? 'quit' : 'keepRunning'
      DesktopWindowManager.setLastWindowClosePolicy(next)
      setPolicy(next)
      setStatus(`Last-window policy set to '${next}'`)
    }
    return [g]
  }, [policy])

  return (
    <View layout={{ flex: 1, padding: 18, gap: 14 }}>
      <View
        style={{ background: theme.surface, cornerRadius: 12, borderColor: theme.border }}
        layout={{ padding: 16, gap: 12, borderWidth: 1 }}
      >
        <Text fontSize={16} fontWeight="bold" color={theme.textStrong}>
          Desktop Multi-Window Manager
        </Text>
        <Text fontSize={13} color={theme.textMuted}>
          {`Open Desktop Windows: ${openCount} | Last-Window Policy: ${policy} | Status: ${status}`}
        </Text>
        <View layout={{ flexDirection: 'row', gap: 10, flexWrap: 'wrap' }}>
          <TextButton label="Open Standard Window" color="#2563eb" gestures={openStandardTap} size="large" />
          <TextButton label="Open Vibrant + Drag Region" color="#7c3aed" gestures={openVibrantTap} size="large" />
          <TextButton label="Toggle Last-Window Policy" color="#0f766e" gestures={togglePolicyTap} size="large" />
          <TextButton label="Close All Child Windows" color="#dc2626" gestures={closeAllTap} size="large" />
        </View>
      </View>

      <View
        style={{ background: theme.surface, cornerRadius: 12, borderColor: theme.border }}
        layout={{ padding: 16, gap: 8, borderWidth: 1 }}
      >
        <Text fontSize={14} fontWeight="semibold" color={theme.text}>
          Window Capabilities
        </Text>
        <Text fontSize={12} color={theme.textMuted}>
          Each window mounts an independent React root via public renderRoot + ViewController, sharing one JS runtime.
          Supports title, bounds, min/max size, alwaysOnTop, hidden/transparent title bar with drag regions, vibrancy,
          close interception, remembered frameAutosaveName, and full teardown on close.
        </Text>
      </View>
    </View>
  )
}
