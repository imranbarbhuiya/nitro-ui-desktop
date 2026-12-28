import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import {
  createDesktopWindow, DesktopApp, DesktopDialog, DesktopMenu, DesktopNotifications,
  DesktopShell, DesktopShortcuts, DesktopTray, getDesktopClipboard, useDesktopInteraction,
  type DesktopSubscription, type DesktopWindow,
} from 'nitro-ui-desktop'
import { useNavigation } from 'nitro-ui-navigation'
import { ScrollView, ScrollViewContent, TapGestureRecognizer, Text, View, type ViewRef } from 'nitro-ui-renderer'
import { Widgets } from 'nitro-ui-widgets'
import { accents, initialFocus, isFocusData, type Accent } from './focusData'
import { useExampleTheme } from './theme'

/** Visited tabs stay mounted. Leave the desktop as we found it when switching away. */
export function DesktopScreen() {
  const navigation = useNavigation()
  const subscribe = useCallback((changed: () => void) => {
    const focus = navigation.addListener('focus', changed)
    const blur = navigation.addListener('blur', changed)
    return () => {
      focus()
      blur()
    }
  }, [navigation])
  const focused = useSyncExternalStore(subscribe, navigation.isFocused)
  return focused ? <DesktopTools /> : null
}

function DesktopTools() {
  const theme = useExampleTheme()
  const [system, setSystem] = useState(false)
  return (
    <View style={{ background: theme.canvas }} layout={{ flex: 1, padding: 20, gap: 16 }}>
      <View layout={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
        <Text fontSize={22} fontWeight="bold" color={theme.textStrong}>Desktop tools</Text>
        <Actions>
          <Button label="Windows & input" primary={!system} onPress={() => setSystem(false)} />
          <Button label="System" primary={system} onPress={() => setSystem(true)} />
        </Actions>
      </View>
      <ScrollView key={system ? 'system' : 'windows'} layout={{ flex: 1 }}>
        <ScrollViewContent layout={{ paddingRight: 12, paddingBottom: 12, gap: 12 }}>
          {system ? <><FocusWidget /><Files /><SystemTools /></> : <><WindowDemo /><DragDemo /></>}
        </ScrollViewContent>
      </ScrollView>
    </View>
  )
}

function Button({ label, primary, onPress }: { label: string, primary?: boolean, onPress: () => void }) {
  const theme = useExampleTheme()
  const ref = useRef<ViewRef>(null)
  const [hover, setHover] = useState(false)
  const gestures = useMemo(() => {
    const tap = new TapGestureRecognizer()
    tap.onTap = onPress
    return [tap]
  }, [onPress])
  useDesktopInteraction(ref, {
    cursor: 'pointer', focusable: true, showsFocusRing: true, onHoverChange: setHover,
    onKeyDown(event) {
      if (event.key !== '\r' && event.key !== ' ') return false
      if (!event.isRepeat) onPress()
      return true
    },
  })
  const background = primary ? (hover ? '#1e40af' : '#1d4ed8') : (hover ? theme.border : theme.chip)
  return (
    <View ref={ref} gestureRecognizers={gestures} style={{ background, cornerRadius: 8 }} layout={{ paddingHorizontal: 14, paddingVertical: 9 }}>
      <Text color={primary ? '#ffffff' : theme.textStrong} fontSize={14} fontWeight="semibold">{label}</Text>
    </View>
  )
}

function Actions({ children }: { children: ReactNode }) {
  return <View layout={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>{children}</View>
}

function Card({ title, children }: { title: string, children: ReactNode }) {
  const theme = useExampleTheme()
  return (
    <View style={{ background: theme.card, borderColor: theme.border, cornerRadius: 12 }} layout={{ borderWidth: 1, padding: 16, gap: 10 }}>
      <Text fontSize={17} fontWeight="semibold" color={theme.textStrong}>{title}</Text>
      {children}
    </View>
  )
}

function Detail({ children }: { children: string }) {
  const theme = useExampleTheme()
  return <Text fontSize={14} color={theme.textSecondary} numberOfLines={3}>{children}</Text>
}

const errorText = (error: unknown) => error instanceof Error ? error.message : String(error)

function Companion({ win, ping }: { win: DesktopWindow, ping: () => void }) {
  const theme = useExampleTheme()
  const [sent, setSent] = useState(0)
  return (
    <View style={{ background: theme.canvas }} layout={{ flex: 1, padding: 20, justifyContent: 'center', gap: 14 }}>
      <Text fontSize={20} fontWeight="semibold" color={theme.textStrong}>NitroUI companion</Text>
      <Detail>{`Pings sent to the main window: ${sent}`}</Detail>
      <Actions>
        <Button primary label="Send a ping" onPress={() => {
          ping()
          setSent(n => n + 1)
        }} />
        <Button label="Close window" onPress={() => win.close()} />
      </Actions>
    </View>
  )
}

function WindowDemo() {
  const [pings, setPings] = useState(0)
  const companion = useRef<{ win: DesktopWindow, closed: DesktopSubscription } | undefined>(undefined)
  const [opened, setOpened] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => () => {
    companion.current?.closed.remove()
    companion.current?.win.destroy()
    companion.current = undefined
  }, [])

  function open() {
    try {
      setError('')
      if (companion.current) return companion.current.win.focus()
      const win = createDesktopWindow(
        { title: 'NitroUI companion', width: 360, height: 220, minWidth: 300, minHeight: 180 },
        win => <Companion win={win} ping={() => setPings(n => n + 1)} />,
      )
      const closed = win.onClose(() => {
        companion.current = undefined
        setOpened(false)
      })
      companion.current = { win, closed }
      setOpened(true)
      win.focus()
    } catch (error) {
      setError(errorText(error))
    }
  }

  return (
    <Card title="Companion window">
      <Detail>Open a second React root and send a ping back here.</Detail>
      <Actions>
        <Button primary label={opened ? 'Focus window' : 'Open window'} onPress={open} />
        <Detail>{`Pings received: ${pings}`}</Detail>
      </Actions>
      {error ? <Detail>{error}</Detail> : null}
    </Card>
  )
}

const notes = ['First draft', 'Ready for review', 'Approved'] as const

function DragDemo() {
  const theme = useExampleTheme()
  const source = useRef<ViewRef>(null)
  const target = useRef<ViewRef>(null)
  const [note, setNote] = useState<string>(notes[0])
  const [over, setOver] = useState(false)
  const [result, setResult] = useState('Drop text or files here')
  const dragSource = useMemo(() => ({ text: note, files: [] }), [note])
  useDesktopInteraction(source, {
    cursor: 'grab', tooltip: 'Right-click to change the note', dragSource,
    onSecondaryClick({ x, y }) {
      if (!source.current) return
      try {
        DesktopMenu.showContextMenu(
          notes.map(label => ({ label, checked: label === note, onClick: () => setNote(label) })),
          { view: source.current, x, y },
        )
      } catch (error) {
        setResult(errorText(error))
      }
    },
  })
  useDesktopInteraction(target, {
    acceptsDrop: true, onDragHoverChange: setOver,
    onDrop({ text, files }) {
      if (files.length > 1) return setResult(`${files.length} files dropped`)
      setResult(files[0]?.split('\\').pop() ?? text?.slice(0, 200) ?? 'Empty drop')
    },
  })
  return (
    <Card title="Drag a note">
      <Detail>Right-click the note to change it, then drag it into the drop area.</Detail>
      <View layout={{ flexDirection: 'row', gap: 10 }}>
        <View ref={source} style={{ background: theme.countBackground, cornerRadius: 8 }} layout={{ flex: 1, padding: 14, minHeight: 70, justifyContent: 'center' }}>
          <Text fontSize={15} fontWeight="semibold" color={theme.countText}>{note}</Text>
        </View>
        <View ref={target} style={{ background: over ? theme.countBackground : theme.canvas, borderColor: over ? '#3b82f6' : theme.border, cornerRadius: 8 }}
          layout={{ flex: 1, borderWidth: 2, padding: 12, justifyContent: 'center' }}>
          <Detail>{over ? 'Release to copy' : result}</Detail>
        </View>
      </View>
    </Card>
  )
}

function Files() {
  const parent = useRef<ViewRef>(null)
  const [file, setFile] = useState('')
  const [status, setStatus] = useState('Select a file to copy its path or locate it in File Explorer.')
  async function choose() {
    if (!parent.current) return
    try {
      const result = await DesktopDialog.showOpenDialog({ title: 'Choose a file', parentView: parent.current })
      if (!parent.current) return
      const path = result.paths[0]
      if (result.canceled || !path) return setStatus('Selection canceled.')
      setFile(path)
      setStatus('Selected file')
    } catch (error) {
      if (parent.current) setStatus(errorText(error))
    }
  }
  function fileAction(action: 'copy' | 'reveal') {
    try {
      if (action === 'copy') getDesktopClipboard().setText(file)
      else DesktopShell.revealInFileManager(file)
      setStatus(action === 'copy' ? 'Path copied to the clipboard.' : 'Selected in File Explorer.')
    } catch (error) {
      setStatus(errorText(error))
    }
  }
  return (
    <Card title="Files & clipboard">
      <View ref={parent} layout={{ gap: 6 }}>
        <Detail>{status}</Detail>
        {file ? <Detail>{file}</Detail> : null}
      </View>
      <Actions>
        <Button primary label="Choose a file" onPress={choose} />
        {file ? <Button label="Copy path" onPress={() => fileAction('copy')} /> : null}
        {file ? <Button label="Show in Explorer" onPress={() => fileAction('reveal')} /> : null}
      </Actions>
    </Card>
  )
}

const shortcut = 'Ctrl+Shift+F9'

const sessionMinutes = 25
const accentNames = Object.keys(accents) as Accent[]

/** Shares its data with `widgets/focus.widget.tsx`. */
function FocusWidget() {
  const [data, setData] = useState(() => {
    const stored = Widgets.getData('focus')
    return isFocusData(stored) ? stored : initialFocus
  })
  useEffect(() => {
    Widgets.setData('focus', data)
  }, [data])

  function toggleSession() {
    if (data.endsAt === null) return setData({ ...data, endsAt: Date.now() + sessionMinutes * 60_000 })
    const level = Number(data.days.at(-1))
    setData({
      ...data,
      endsAt: null,
      today: data.today + sessionMinutes,
      streak: level === 0 ? data.streak + 1 : data.streak,
      days: `${data.days.slice(0, -1)}${Math.min(4, level + 3)}`,
    })
  }
  return (
    <Card title="Focus widget">
      <Actions>
        <Button label={data.endsAt === null ? 'Start session' : 'Finish session'} primary onPress={toggleSession} />
        <Button label={`Color: ${data.accent}`} onPress={() => setData({ ...data, accent: accentNames[(accentNames.indexOf(data.accent) + 1) % accentNames.length] ?? 'green' })} />
      </Actions>
      <Detail>{`${data.streak} day streak, ${data.today} minutes today. Install the MSIX package, then add Focus from the Widgets Board (Win+W).`}</Detail>
    </Card>
  )
}

function SystemTools() {
  const tray = useRef<DesktopTray | undefined>(undefined)
  const hotkey = useRef<string | undefined>(undefined)
  const [hasTray, setHasTray] = useState(false)
  const [registered, setRegistered] = useState(false)
  const [status, setStatus] = useState('The tray icon and global shortcut work while this panel is open.')
  const [notificationId] = useState(() => `desktop-example-${Date.now()}`)
  const listener = useRef<DesktopSubscription | undefined>(undefined)

  useEffect(() => () => {
    tray.current?.remove()
    tray.current = undefined
    if (listener.current) {
      listener.current.remove()
      listener.current = undefined
      DesktopNotifications.cancel(notificationId)
    }
    if (hotkey.current) {
      try {
        DesktopShortcuts.unregister(hotkey.current)
      } catch (error) {
        console.warn(errorText(error))
      }
      hotkey.current = undefined
    }
  }, [notificationId])

  function activate(from: string) {
    try {
      DesktopApp.activate()
      setStatus(`Requested activation from the ${from}.`)
    } catch (error) {
      setStatus(errorText(error))
    }
  }
  function toggleTray() {
    let icon: DesktopTray | undefined
    try {
      if (tray.current) {
        tray.current.remove()
        tray.current = undefined
        setHasTray(false)
        return setStatus('Tray icon removed.')
      }
      icon = new DesktopTray({ tooltip: 'NitroUI desktop tools' })
      icon.setMenu([{ label: 'Show NitroUI', onClick: () => activate('tray menu') }])
      tray.current = icon
      setHasTray(true)
      setStatus('Find “NitroUI desktop tools” in the notification area, then choose Show NitroUI from its menu.')
    } catch (error) {
      icon?.remove()
      setStatus(errorText(error))
    }
  }
  function toggleShortcut() {
    try {
      if (hotkey.current) {
        DesktopShortcuts.unregister(hotkey.current)
        hotkey.current = undefined
        setRegistered(false)
        setStatus('Shortcut released.')
      } else {
        hotkey.current = DesktopShortcuts.register(shortcut, () => {
          if (hotkey.current) activate('global shortcut')
        })
        setRegistered(true)
        setStatus(`Switch to another app and press ${shortcut} to bring this window forward.`)
      }
    } catch (error) {
      setStatus(errorText(error))
    }
  }
  async function notify() {
    try {
      listener.current ??= DesktopNotifications.onClick(({ id }) => {
        if (id === notificationId) setStatus('Notification clicked.')
      })
      await DesktopNotifications.show({ id: notificationId, title: 'NitroUI desktop tools', body: 'Click to return to the example.' })
      if (listener.current) setStatus('Sent a silent notification. Check Notification Center if no banner appears.')
    } catch (error) {
      setStatus(errorText(error))
    }
  }
  return (
    <Card title="Tray, shortcuts & notifications">
      <Actions>
        <Button label={hasTray ? 'Remove tray icon' : 'Add tray icon'} onPress={toggleTray} />
        <Button label={`${registered ? 'Release' : 'Register'} ${shortcut}`} onPress={toggleShortcut} />
        <Button label="Send notification" onPress={notify} />
      </Actions>
      <Detail>{status}</Detail>
    </Card>
  )
}
