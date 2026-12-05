import { useMemo, type ReactNode } from 'react'
import { isDesktopSupported, SourceList, type SourceListItem } from 'nitro-ui-desktop'
import { Platform } from 'nitro-ui-macos'
import {
  createBottomTabNavigator,
  createSplitNavigator,
  NavigationContainer,
} from 'nitro-ui-navigation'
import { View } from 'nitro-ui-renderer'
import exploreIcon from './assets/icons/explore.svg'
import homeIcon from './assets/icons/home.svg'
import type { AppTheme } from './theme'

export type SectionId = 'overview' | 'checklist' | 'platform'

type SplitParams = {
  Sidebar: undefined
  Detail: undefined
}

const Split = createSplitNavigator<SplitParams>()
const Tab = createBottomTabNavigator()

interface AdaptiveShellProps {
  activeSection: SectionId
  onSelectSection: (section: SectionId) => void
  remainingCount: number
  theme: AppTheme
  renderSection: (section: SectionId) => ReactNode
}

function isSectionId(value: string): value is SectionId {
  return value === 'overview' || value === 'checklist' || value === 'platform'
}

const sectionTitles: Record<SectionId, string> = {
  overview: 'Overview',
  checklist: 'Checklist',
  platform: 'Platform',
}

/**
 * Renders a native AppKit SplitView + SourceList sidebar on macOS
 * and a native bottom tab bar on iOS and Android.
 */
export function AdaptiveShell({
  activeSection,
  onSelectSection,
  remainingCount,
  theme,
  renderSection,
}: AdaptiveShellProps) {
  const sidebarItems = useMemo<SourceListItem[]>(
    () => [
      { id: 'sec-app', label: 'Cross-Platform', isSection: true },
      { id: 'overview', parentId: 'sec-app', label: 'Overview', symbolName: 'house' },
      {
        id: 'checklist',
        parentId: 'sec-app',
        label: 'Checklist',
        symbolName: 'checklist',
        badge: remainingCount > 0 ? String(remainingCount) : undefined,
      },
      { id: 'platform', parentId: 'sec-app', label: 'Platform', symbolName: 'slider.horizontal.3' },
    ],
    [remainingCount],
  )

  if (Platform.OS === 'macos' && isDesktopSupported()) {
    return (
      <NavigationContainer>
        <Split.Navigator
          initialRouteName="Detail"
          sidebarWidth={216}
          minimumSidebarWidth={180}
          maximumSidebarWidth={280}
          minimumDetailWidth={420}
        >
          <Split.Screen name="Sidebar" options={{ title: 'CrossPlatformExample' }}>
            {() => (
              <View layout={{ flex: 1, paddingVertical: 8 }}>
                <SourceList
                  items={sidebarItems}
                  selectedId={activeSection}
                  accessibilityLabel="Navigation Sidebar"
                  onSelect={(id) => {
                    if (isSectionId(id)) {
                      onSelectSection(id)
                    }
                  }}
                  layout={{ flex: 1 }}
                />
              </View>
            )}
          </Split.Screen>
          <Split.Screen name="Detail" options={{ title: sectionTitles[activeSection] }}>
            {() => (
              <View style={{ background: theme.canvas }} layout={{ flex: 1 }}>
                {renderSection(activeSection)}
              </View>
            )}
          </Split.Screen>
        </Split.Navigator>
      </NavigationContainer>
    )
  }

  return (
    <NavigationContainer>
      <Tab.Navigator>
        <Tab.Screen
          name="Overview"
          options={{
            tabBarIcon: Platform.select({ ios: { sfSymbol: 'house' }, android: homeIcon }),
          }}
        >
          {() => (
            <View style={{ background: theme.canvas }} layout={{ flex: 1 }}>
              {renderSection('overview')}
            </View>
          )}
        </Tab.Screen>
        <Tab.Screen
          name="Checklist"
          options={{
            tabBarIcon: Platform.select({ ios: { sfSymbol: 'checklist' }, android: exploreIcon }),
            tabBarBadge: remainingCount > 0 ? remainingCount : undefined,
          }}
        >
          {() => (
            <View style={{ background: theme.canvas }} layout={{ flex: 1 }}>
              {renderSection('checklist')}
            </View>
          )}
        </Tab.Screen>
        <Tab.Screen
          name="Platform"
          options={{
            tabBarIcon: Platform.select({ ios: { sfSymbol: 'slider.horizontal.3' }, android: exploreIcon }),
          }}
        >
          {() => (
            <View style={{ background: theme.canvas }} layout={{ flex: 1 }}>
              {renderSection('platform')}
            </View>
          )}
        </Tab.Screen>
      </Tab.Navigator>
    </NavigationContainer>
  )
}
