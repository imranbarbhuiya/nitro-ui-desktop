import {
  Button,
  createDesktopWindow,
  DesktopApp,
  DesktopMenu,
  DesktopWindowManager,
  isDesktopSupported,
  isMacOS,
  type DesktopWindow,
  type MenuItem,
} from 'nitro-ui-desktop'
import { Text, View } from 'nitro-ui-renderer'
import type { SectionId } from './AdaptiveShell'
import { useAppTheme } from './theme'

function CompanionWindowContent({
  win,
  remainingCount,
  totalCount,
}: {
  win: DesktopWindow
  remainingCount: number
  totalCount: number
}) {
  const theme = useAppTheme()
  return (
    <View
      style={{ background: theme.canvas }}
      layout={{ flex: 1, padding: 20, gap: 12, justifyContent: 'center' }}
    >
      <Text fontSize={18} fontWeight="bold" color={theme.text}>
        Companion Window
      </Text>
      <Text fontSize={13} color={theme.textMuted}>
        Opened via createDesktopWindow from shared src/ code, guarded by isDesktopSupported().
      </Text>
      <View
        style={{ background: theme.card, cornerRadius: 10, borderColor: theme.cardBorder }}
        layout={{ padding: 14, gap: 4, borderWidth: 1 }}
      >
        <Text fontSize={12} fontWeight="semibold" color={theme.textMuted}>
          Checklist snapshot
        </Text>
        <Text fontSize={15} fontWeight="semibold" color={theme.text}>
          {`${remainingCount} of ${totalCount} items remaining`}
        </Text>
      </View>
      <View layout={{ flexDirection: 'row', justifyContent: 'flex-end', marginTop: 4 }}>
        <Button title="Close" onPress={() => win.close()} />
      </View>
    </View>
  )
}

export function installDesktopMenu(options: {
  onSelectSection: (section: SectionId) => void
  onAddTask: () => void
  onOpenCompanion: () => void
}): void {
  if (!isDesktopSupported()) return

  const menu: MenuItem[] = [
    {
      label: 'CrossPlatformExample',
      submenu: [
        { role: 'about' },
        { type: 'separator' },
        { role: 'hide' },
        { role: 'hideOthers' },
        { role: 'unhide' },
        { type: 'separator' },
        { role: 'quit' },
      ],
    },
    {
      label: 'File',
      submenu: [
        {
          id: 'file-add-task',
          label: 'Add Checklist Item',
          shortcut: 'CmdOrCtrl+N',
          onClick: options.onAddTask,
        },
        {
          id: 'file-companion',
          label: 'Open Companion Window',
          shortcut: 'CmdOrCtrl+Shift+N',
          onClick: options.onOpenCompanion,
        },
        { type: 'separator' },
        { role: 'close' },
      ],
    },
    {
      label: 'View',
      submenu: [
        {
          id: 'view-overview',
          label: 'Overview',
          shortcut: 'CmdOrCtrl+1',
          onClick: () => options.onSelectSection('overview'),
        },
        {
          id: 'view-checklist',
          label: 'Checklist',
          shortcut: 'CmdOrCtrl+2',
          onClick: () => options.onSelectSection('checklist'),
        },
        {
          id: 'view-platform',
          label: 'Platform',
          shortcut: 'CmdOrCtrl+3',
          onClick: () => options.onSelectSection('platform'),
        },
        { type: 'separator' },
        { role: 'toggleFullscreen' },
      ],
    },
    {
      label: 'Window',
      submenu: [
        { role: 'minimize' },
        { role: 'zoom' },
        { type: 'separator' },
        { role: 'front' },
      ],
    },
  ]

  DesktopMenu.setApplicationMenu(menu)
}

export function updateDockBadge(remainingCount: number, enabled: boolean): void {
  if (!isMacOS()) return
  DesktopApp.setDockBadge(enabled && remainingCount > 0 ? String(remainingCount) : '')
}

export function clearDockBadge(): void {
  if (!isMacOS()) return
  DesktopApp.setDockBadge('')
}

export function openCompanionWindow(
  remainingCount: number,
  totalCount: number,
  onWindowCountChange: (count: number) => void,
): void {
  if (!isDesktopSupported()) return
  const win = createDesktopWindow(
    {
      title: 'Companion',
      width: 380,
      height: 220,
      minWidth: 300,
      minHeight: 180,
    },
    (desktopWindow) => (
      <CompanionWindowContent
        win={desktopWindow}
        remainingCount={remainingCount}
        totalCount={totalCount}
      />
    ),
  )
  onWindowCountChange(DesktopWindowManager.getOpenWindowCount())
  const sub = win.onClose(() => {
    sub.remove()
    onWindowCountChange(DesktopWindowManager.getOpenWindowCount())
  })
}

export function getOpenWindowCount(): number {
  if (!isDesktopSupported()) return 0
  return DesktopWindowManager.getOpenWindowCount()
}
