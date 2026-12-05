import { useEffect, useMemo, useRef, useState } from 'react'
import {
  createDesktopWindow,
  DesktopWindowManager,
  type DesktopWindow,
  type LastWindowClosePolicy,
} from 'nitro-ui-desktop'
import { TapGestureRecognizer, Text, View, type ViewRef } from 'nitro-ui-renderer'
import { useExampleTheme } from '../theme'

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
        <View
          style={{ background: '#2563eb', cornerRadius: 8 }}
          layout={{ paddingVertical: 8, paddingHorizontal: 12 }}
          gestureRecognizers={incTap}
        >
          <Text fontSize={12} fontWeight="semibold" color="#ffffff">
            Increment Child
          </Text>
        </View>
        <View
          style={{ background: blockClose ? '#d97706' : '#475569', cornerRadius: 8 }}
          layout={{ paddingVertical: 8, paddingHorizontal: 12 }}
          gestureRecognizers={toggleBlockTap}
        >
          <Text fontSize={12} fontWeight="semibold" color="#ffffff">
            {blockClose ? 'Unblock Close' : 'Block Close'}
          </Text>
        </View>
        <View
          style={{ background: '#dc2626', cornerRadius: 8 }}
          layout={{ paddingVertical: 8, paddingHorizontal: 12 }}
          gestureRecognizers={closeTap}
        >
          <Text fontSize={12} fontWeight="semibold" color="#ffffff">
            Close Window
          </Text>
        </View>
      </View>
    </View>
  )
}

export function DesktopWindowsScreen() {
  const theme = useExampleTheme()
  const [openCount, setOpenCount] = useState(() => DesktopWindowManager.getOpenWindowCount())
  const [policy, setPolicy] = useState<LastWindowClosePolicy>(() =>
    DesktopWindowManager.getLastWindowClosePolicy(),
  )
  const [status, setStatus] = useState('Ready')
  const openWindowsRef = useRef<DesktopWindow[]>([])

  const refreshCount = () => {
    setOpenCount(DesktopWindowManager.getOpenWindowCount())
  }

  const openStandardTap = useMemo(() => {
    const g = new TapGestureRecognizer()
    g.onTap = () => {
      const idx = openWindowsRef.current.length + 1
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
      win.onClose(() => {
        openWindowsRef.current = openWindowsRef.current.filter((item) => item.id !== win.id)
        setStatus(`Closed Secondary Window #${idx}`)
        refreshCount()
      })
      openWindowsRef.current.push(win)
      setStatus(`Opened Secondary Window #${idx}`)
      refreshCount()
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
      win.onClose(() => {
        openWindowsRef.current = openWindowsRef.current.filter((item) => item.id !== win.id)
        setStatus('Closed Vibrant Window')
        refreshCount()
      })
      openWindowsRef.current.push(win)
      setStatus('Opened Vibrant Always-on-Top Window')
      refreshCount()
    }
    return [g]
  }, [])

  const closeAllTap = useMemo(() => {
    const g = new TapGestureRecognizer()
    g.onTap = () => {
      const copy = [...openWindowsRef.current]
      openWindowsRef.current = []
      for (const win of copy) {
        win.destroy()
      }
      setStatus(`Destroyed ${copy.length} child window(s)`)
      refreshCount()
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
          <View
            style={{ background: '#2563eb', cornerRadius: 8 }}
            layout={{ paddingVertical: 8, paddingHorizontal: 14 }}
            gestureRecognizers={openStandardTap}
          >
            <Text fontSize={13} fontWeight="semibold" color="#ffffff">
              Open Standard Window
            </Text>
          </View>
          <View
            style={{ background: '#7c3aed', cornerRadius: 8 }}
            layout={{ paddingVertical: 8, paddingHorizontal: 14 }}
            gestureRecognizers={openVibrantTap}
          >
            <Text fontSize={13} fontWeight="semibold" color="#ffffff">
              Open Vibrant + Drag Region
            </Text>
          </View>
          <View
            style={{ background: '#0f766e', cornerRadius: 8 }}
            layout={{ paddingVertical: 8, paddingHorizontal: 14 }}
            gestureRecognizers={togglePolicyTap}
          >
            <Text fontSize={13} fontWeight="semibold" color="#ffffff">
              Toggle Last-Window Policy
            </Text>
          </View>
          <View
            style={{ background: '#dc2626', cornerRadius: 8 }}
            layout={{ paddingVertical: 8, paddingHorizontal: 14 }}
            gestureRecognizers={closeAllTap}
          >
            <Text fontSize={13} fontWeight="semibold" color="#ffffff">
              Close All Child Windows
            </Text>
          </View>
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
