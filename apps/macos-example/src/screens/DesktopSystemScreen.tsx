import { useEffect, useMemo, useRef, useState } from 'react'
import {
  DesktopApp,
  DesktopClipboard,
  DesktopDialog,
  DesktopNotifications,
  DesktopShell,
  type NotificationPermission,
} from 'nitro-ui-desktop'
import { TapGestureRecognizer, Text, View } from 'nitro-ui-renderer'

export function DesktopSystemScreen() {
  const [log, setLog] = useState('Ready')
  const [notifStatus, setNotifStatus] = useState<NotificationPermission>('notDetermined')
  const [badge, setBadge] = useState(() => DesktopApp.getDockBadge())
  const [clipboardText, setClipboardText] = useState('(isolated pasteboard)')
  const isolatedClipboard = useMemo(() => new DesktopClipboard('nitro-example-gallery-pb'), [])
  const notifStatusRef = useRef<NotificationPermission>('notDetermined')
  const notifRequestInFlightRef = useRef(false)

  const locale = useMemo(() => DesktopApp.getLocale(), [])
  const reducedMotion = useMemo(() => DesktopApp.isReducedMotionEnabled(), [])
  const accentHex = useMemo(() => `#${DesktopApp.getAccentColor().toString(16).padStart(8, '0')}`, [])
  const screensCount = useMemo(() => DesktopApp.getScreens().length, [])
  const loginStatus = useMemo(() => DesktopApp.getLaunchAtLoginStatus(), [])
  const tempDir = useMemo(() => DesktopApp.getPath('temp'), [])

  useEffect(() => {
    let active = true
    void DesktopNotifications.getPermissionStatus().then((status) => {
      if (!active) return
      notifStatusRef.current = status
      setNotifStatus(status)
    })
    const clickSub = DesktopNotifications.onClick((event) => {
      setLog(`Notification clicked (${event.id}, ${event.actionId})`)
    })
    return () => {
      active = false
      clickSub.remove()
    }
  }, [])

  const openDialogTap = useMemo(() => {
    const g = new TapGestureRecognizer()
    g.onTap = () => {
      void DesktopDialog.showOpenDialog({
        title: 'Choose Files',
        allowsMultipleSelection: true,
        filters: [{ name: 'Text & Images', extensions: ['txt', 'md', 'png', 'jpg'] }],
      }).then((res) => {
        setLog(res.canceled ? 'Open dialog canceled' : `Selected: ${res.paths.join(', ')}`)
      })
    }
    return [g]
  }, [])

  const saveDialogTap = useMemo(() => {
    const g = new TapGestureRecognizer()
    g.onTap = () => {
      void DesktopDialog.showSaveDialog({
        title: 'Save Document',
        defaultFileName: 'nitro-note.txt',
        filters: [{ name: 'Text', extensions: ['txt'] }],
      }).then((res) => {
        setLog(res.canceled ? 'Save dialog canceled' : `Save path: ${res.path ?? ''}`)
      })
    }
    return [g]
  }, [])

  const messageBoxTap = useMemo(() => {
    const g = new TapGestureRecognizer()
    g.onTap = () => {
      void DesktopDialog.showMessageBox({
        title: 'NitroUI Desktop Dialog',
        message: 'Native async message box with custom buttons.',
        style: 'info',
        buttons: ['OK', 'Cancel'],
      }).then((res) => {
        setLog(`Message box button index: ${res.buttonIndex}`)
      })
    }
    return [g]
  }, [])

  const clipboardRoundTripTap = useMemo(() => {
    const g = new TapGestureRecognizer()
    g.onTap = () => {
      isolatedClipboard.setHtml('<b>Hello Nitro</b>', 'Hello Nitro')
      const text = isolatedClipboard.getText() ?? ''
      const html = isolatedClipboard.getHtml() ?? ''
      setClipboardText(`text="${text}" html="${html}" changes=${isolatedClipboard.changeCount}`)
      setLog('Wrote and read HTML+Text on private clipboard')
    }
    return [g]
  }, [isolatedClipboard])

  const revealTempTap = useMemo(() => {
    const g = new TapGestureRecognizer()
    g.onTap = () => {
      DesktopShell.revealInFileManager(tempDir)
      setLog(`Revealed ${tempDir}`)
    }
    return [g]
  }, [tempDir])

  const notifyTap = useMemo(() => {
    const g = new TapGestureRecognizer()
    g.onTap = () => {
      if (notifRequestInFlightRef.current) {
        setLog('Waiting for notification permission response…')
        return
      }
      notifRequestInFlightRef.current = true
      void DesktopNotifications.getPermissionStatus()
        .then((status) =>
          status === 'notDetermined' ? DesktopNotifications.requestPermission() : status,
        )
        .then((status) => {
          notifStatusRef.current = status
          setNotifStatus(status)
          if (status !== 'authorized' && status !== 'provisional') {
            setLog(`Notification permission: ${status}`)
            return
          }
          return DesktopNotifications.show({
            title: 'NitroUI Example',
            body: 'Hello from NitroUI on macOS',
          }).then((id) => {
            setLog(`Notification sent (${id})`)
          })
        })
        .catch((error: unknown) => {
          setLog(`Notification failed: ${String(error)}`)
        })
        .finally(() => {
          notifRequestInFlightRef.current = false
        })
    }
    return [g]
  }, [])

  const toggleBadgeTap = useMemo(() => {
    const g = new TapGestureRecognizer()
    g.onTap = () => {
      try {
        const current = DesktopApp.getDockBadge()
        const next = current === '' ? '3' : ''
        DesktopApp.setDockBadge(next)
        const applied = DesktopApp.getDockBadge()
        setBadge(applied)
        if (applied === '') {
          setLog('Cleared Dock badge')
        } else if (
          notifStatusRef.current !== 'authorized' &&
          notifStatusRef.current !== 'provisional'
        ) {
          setLog(`Set Dock badge to '${applied}' (allow notifications if macOS hides Dock badges)`)
        } else {
          setLog(`Set Dock badge to '${applied}'`)
        }
      } catch (error: unknown) {
        setLog(`Dock badge failed: ${String(error)}`)
      }
    }
    return [g]
  }, [])

  return (
    <View layout={{ flex: 1, padding: 18, gap: 12 }}>
      <View
        style={{ background: '#ffffff', cornerRadius: 12, borderColor: '#d7deea' }}
        layout={{ padding: 14, gap: 10, borderWidth: 1 }}
      >
        <Text fontSize={16} fontWeight="bold" color="#0f172a">
          Dialogs, Clipboard, Shell & System Info
        </Text>
        <Text fontSize={12} color="#475569">
          {`Locale: ${locale} | Accent: ${accentHex} | Reduced Motion: ${String(reducedMotion)} | Screens: ${screensCount}`}
        </Text>
        <Text fontSize={12} color="#475569">
          {`Notifications: ${notifStatus} | Dock Badge: ${badge === '' ? 'none' : badge} | Launch at Login: ${loginStatus} | Temp: ${tempDir}`}
        </Text>
        <Text fontSize={12} color="#1e40af">
          {`Clipboard: ${clipboardText}`}
        </Text>
        <Text fontSize={12} color="#0f766e">
          {`Status: ${log}`}
        </Text>
        <View layout={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
          <View
            style={{ background: '#2563eb', cornerRadius: 8 }}
            layout={{ paddingVertical: 8, paddingHorizontal: 12 }}
            gestureRecognizers={openDialogTap}
          >
            <Text fontSize={12} fontWeight="semibold" color="#ffffff">
              Open Dialog
            </Text>
          </View>
          <View
            style={{ background: '#4f46e5', cornerRadius: 8 }}
            layout={{ paddingVertical: 8, paddingHorizontal: 12 }}
            gestureRecognizers={saveDialogTap}
          >
            <Text fontSize={12} fontWeight="semibold" color="#ffffff">
              Save Dialog
            </Text>
          </View>
          <View
            style={{ background: '#0891b2', cornerRadius: 8 }}
            layout={{ paddingVertical: 8, paddingHorizontal: 12 }}
            gestureRecognizers={messageBoxTap}
          >
            <Text fontSize={12} fontWeight="semibold" color="#ffffff">
              Message Box
            </Text>
          </View>
          <View
            style={{ background: '#059669', cornerRadius: 8 }}
            layout={{ paddingVertical: 8, paddingHorizontal: 12 }}
            gestureRecognizers={clipboardRoundTripTap}
          >
            <Text fontSize={12} fontWeight="semibold" color="#ffffff">
              Clipboard Test
            </Text>
          </View>
          <View
            style={{ background: badge === '' ? '#7c3aed' : '#475569', cornerRadius: 8 }}
            layout={{ paddingVertical: 8, paddingHorizontal: 12 }}
            gestureRecognizers={toggleBadgeTap}
          >
            <Text fontSize={12} fontWeight="semibold" color="#ffffff">
              {badge === '' ? 'Set Dock Badge' : 'Clear Dock Badge'}
            </Text>
          </View>
          <View
            style={{ background: '#db2777', cornerRadius: 8 }}
            layout={{ paddingVertical: 8, paddingHorizontal: 12 }}
            gestureRecognizers={notifyTap}
          >
            <Text fontSize={12} fontWeight="semibold" color="#ffffff">
              Send Notification
            </Text>
          </View>
          <View
            style={{ background: '#475569', cornerRadius: 8 }}
            layout={{ paddingVertical: 8, paddingHorizontal: 12 }}
            gestureRecognizers={revealTempTap}
          >
            <Text fontSize={12} fontWeight="semibold" color="#ffffff">
              Reveal Temp
            </Text>
          </View>
        </View>
      </View>
    </View>
  )
}
