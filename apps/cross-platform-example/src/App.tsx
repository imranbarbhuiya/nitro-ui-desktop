import { useCallback, useEffect, useRef, useState } from 'react'
import { isDesktopSupported } from 'nitro-ui-desktop'
import { Platform } from 'nitro-ui-macos'
import type { ColorSchemeOverride } from 'nitro-ui-renderer'
import { AdaptiveShell, type SectionId } from './AdaptiveShell'
import {
  clearDockBadge,
  getOpenWindowCount,
  installDesktopMenu,
  openCompanionWindow,
  updateDockBadge,
} from './desktop'
import {
  ChecklistScreen,
  OverviewScreen,
  PlatformScreen,
  type ChecklistItem,
} from './screens'
import { useAppTheme } from './theme'

const initialItems: ChecklistItem[] = [
  { id: 1, title: 'Share one src/ tree across iOS and macOS', done: true },
  { id: 2, title: 'Adapt sidebar on macOS and tabs on iOS', done: true },
  { id: 3, title: 'Guard nitro-ui-desktop menus and windows', done: false },
  { id: 4, title: 'Try Cmd+1..3 shortcuts on macOS', done: false },
]

const startupLabel = Platform.select({
  ios: 'ios',
  android: 'android',
  macos: 'macos',
})

console.info(
  `CROSS_PLATFORM_READY os=${Platform.OS} select=${startupLabel} desktop=${isDesktopSupported()}`,
)

export function App() {
  const theme = useAppTheme()
  const [activeSection, setActiveSection] = useState<SectionId>('overview')
  const [items, setItems] = useState<ChecklistItem[]>(initialItems)
  const [dockBadgeEnabled, setDockBadgeEnabled] = useState(true)
  const [openWindows, setOpenWindows] = useState(() => getOpenWindowCount())
  const [appearanceMode, setAppearanceMode] = useState<ColorSchemeOverride>('auto')
  const nextIdRef = useRef(initialItems.length + 1)

  const remainingCount = items.filter((item) => !item.done).length
  const countsRef = useRef({ remaining: remainingCount, total: items.length })
  useEffect(() => {
    countsRef.current = { remaining: remainingCount, total: items.length }
  }, [remainingCount, items.length])

  const handleAddTask = useCallback(() => {
    const id = nextIdRef.current
    nextIdRef.current += 1
    setItems((prev) => [...prev, { id: id, title: `Shared item #${id}`, done: false }])
  }, [])

  const handleToggleTask = useCallback((id: number) => {
    setItems((prev) =>
      prev.map((item) => (item.id === id ? { ...item, done: !item.done } : item)),
    )
  }, [])

  const handleResetTasks = useCallback(() => {
    nextIdRef.current = initialItems.length + 1
    setItems(initialItems)
  }, [])

  const handleOpenCompanion = useCallback(() => {
    openCompanionWindow(countsRef.current.remaining, countsRef.current.total, setOpenWindows)
  }, [])

  useEffect(() => {
    installDesktopMenu({
      onSelectSection: setActiveSection,
      onAddTask: handleAddTask,
      onOpenCompanion: handleOpenCompanion,
    })
    return () => {
      clearDockBadge()
    }
  }, [handleAddTask, handleOpenCompanion])

  useEffect(() => {
    updateDockBadge(remainingCount, dockBadgeEnabled)
  }, [remainingCount, dockBadgeEnabled])

  return (
    <AdaptiveShell
      activeSection={activeSection}
      onSelectSection={setActiveSection}
      remainingCount={remainingCount}
      theme={theme}
      renderSection={(section) => {
        if (section === 'checklist') {
          return (
            <ChecklistScreen
              theme={theme}
              items={items}
              onToggle={handleToggleTask}
              onAdd={handleAddTask}
              onReset={handleResetTasks}
            />
          )
        }
        if (section === 'platform') {
          return (
            <PlatformScreen
              theme={theme}
              appearanceMode={appearanceMode}
              onChangeAppearance={setAppearanceMode}
            />
          )
        }
        return (
          <OverviewScreen
            theme={theme}
            remainingCount={remainingCount}
            totalCount={items.length}
            openWindows={openWindows}
            dockBadgeEnabled={dockBadgeEnabled}
            onToggleDockBadge={() => setDockBadgeEnabled((prev) => !prev)}
            onOpenCompanion={handleOpenCompanion}
            onAddTask={handleAddTask}
          />
        )
      }}
    />
  )
}
