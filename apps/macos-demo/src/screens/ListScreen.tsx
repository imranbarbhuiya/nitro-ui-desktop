import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { isMacOS } from 'nitro-ui-desktop'
import {
  Image,
  List,
  ListDataSource,
  Text,
  View,
  type ListItem,
  type ListRenderers,
  type ScrollEvent,
} from 'nitro-ui-renderer'
import { MetricTile, SectionHeading } from '../components/DemoPrimitives'
import { ListMetrics } from '../components/ListMetrics'
import { Button } from '../controls'
import type { DemoTheme } from '../theme'
import { getProceduralAvatarPool } from '../utils/avatars'

const TOTAL_ROWS = 100_000
/** A search stops at this many matches, to stay responsive while typing. */
const MAX_MATCHES = 2_000

/** A count at the cap gets a plus, as there can be more matches than the search looked for. */
export function formatMatchCount(count: number): string {
  return count >= MAX_MATCHES ? `${MAX_MATCHES.toLocaleString()}+` : count.toLocaleString()
}

type InboxListTypes = {
  section: { title: string; subtitle: string }
  message: {
    avatarIndex: number
    sender: string
    subject: string
    preview: string
    timestamp: string
    unread: boolean
    folder: string
  }
}

const senders = [
  'Amina Patel',
  'Liam Chen',
  'Sofia Lindholm',
  'Marcus Grant',
  'Yuki Takahashi',
  'Elena Novak',
  'Omar Hassan',
  'Clara Morales',
  'David Kim',
  'Nadia Benali',
]

const subjects = [
  'Design review notes for Thursday',
  'Updated flight itinerary to Lisbon',
  'Quarterly budget spreadsheet attached',
  'Coffee near the studio next week?',
  'Photos from the Saturday coastal hike',
  'Draft agenda for Monday standup',
  'Feedback on the new onboarding copy',
  'Receipt from Harbor Coffee Roasters',
  'Book club pick for December',
  'Quick question about the shared calendar',
]

const previews = [
  'I left a few comments in the shared document about spacing and typography before tomorrow morning.',
  'The departure gate moved to Terminal B, so we have an extra twenty minutes before boarding begins.',
  'Let me know if the updated numbers look right once you have a moment to look through the second tab.',
  'Are you free around two on Wednesday? There is a new bakery two blocks down from the station.',
  'Uploaded the full album from the trail overlook. The afternoon light turned out better than expected.',
  'We only have three topics to cover this week, so we should be able to wrap up fifteen minutes early.',
]

const folders = ['Inbox', 'Work', 'Personal', 'Travel']

const dayGroups = ['Today', 'Yesterday', 'Earlier This Week', 'Last Week', 'Earlier This Month']

function buildInboxItems(query: string): ListItem<InboxListTypes>[] {
  const normalized = query.trim().toLowerCase()
  const items: ListItem<InboxListTypes>[] = []

  if (normalized === '') {
    for (let i = 0; i < TOTAL_ROWS; i += 1) {
      if (i % 50 === 0) {
        const groupIndex = Math.floor(i / 50)
        // Every 50th row is a section, so each section has 49 messages.
        const firstMessage = groupIndex * 49 + 1
        const groupLabel =
          groupIndex < dayGroups.length
            ? (dayGroups[groupIndex] ?? 'Archive')
            : `Archive · Thread Group ${groupIndex + 1}`
        items.push({
          key: `sec-${i}`,
          type: 'section',
          data: {
            title: groupLabel,
            subtitle: `Messages ${firstMessage}–${firstMessage + 48}`,
          },
        })
      } else {
        const sender = senders[i % senders.length] ?? 'Amina Patel'
        const subject = subjects[i % subjects.length] ?? 'Design review notes'
        const preview = previews[i % previews.length] ?? ''
        const folder = folders[i % folders.length] ?? 'Inbox'
        const minute = String(i % 60).padStart(2, '0')
        const hour = String(8 + (Math.floor(i / 60) % 12)).padStart(2, '0')
        items.push({
          key: `msg-${i}`,
          type: 'message',
          data: {
            avatarIndex: i % 24,
            sender: sender,
            subject: subject,
            preview: preview,
            timestamp: `${hour}:${minute}`,
            unread: i < 12 || i % 17 === 0,
            folder: folder,
          },
        })
      }
    }
    return items
  }

  let matches = 0
  for (let i = 0; i < TOTAL_ROWS && matches < MAX_MATCHES; i += 1) {
    if (i % 50 === 0) {
      continue
    }
    const sender = senders[i % senders.length] ?? 'Amina Patel'
    const subject = subjects[i % subjects.length] ?? 'Design review notes'
    const preview = previews[i % previews.length] ?? ''
    const folder = folders[i % folders.length] ?? 'Inbox'
    const haystack = `${sender} ${subject} ${preview} ${folder}`.toLowerCase()
    if (haystack.includes(normalized)) {
      const minute = String(i % 60).padStart(2, '0')
      const hour = String(8 + (Math.floor(i / 60) % 12)).padStart(2, '0')
      items.push({
        key: `msg-${i}`,
        type: 'message',
        data: {
          avatarIndex: i % 24,
          sender: sender,
          subject: subject,
          preview: preview,
          timestamp: `${hour}:${minute}`,
          unread: i < 12 || i % 17 === 0,
          folder: folder,
        },
      })
      matches += 1
    }
  }
  return items
}

export function ListScreen({
  theme,
  searchQuery,
  onClearSearch,
  onMatchCountChange,
}: {
  theme: DemoTheme
  searchQuery: string
  onClearSearch: () => void
  onMatchCountChange?: (count: number) => void
}) {
  const avatars = useMemo(() => getProceduralAvatarPool(), [])
  const dataSource = useMemo(() => new ListDataSource<InboxListTypes>(), [])
  const [itemCount, setItemCount] = useState(TOTAL_ROWS)

  useEffect(() => {
    const nextItems = buildInboxItems(searchQuery)
    dataSource.replaceData(nextItems, false)
    setItemCount(nextItems.length)
    onMatchCountChange?.(nextItems.length)
  }, [dataSource, searchQuery, onMatchCountChange])

  const [anchor, setAnchor] = useState<
    { type: 'section' | 'message'; key: string; alignment?: number } | undefined
  >(undefined)
  // The anchor is declarative, so clear it first: the user may have scrolled away since the last jump.
  const jumpTo = (next: { type: 'section' | 'message'; key: string; alignment: number }) => {
    setAnchor(undefined)
    setTimeout(() => {
      setAnchor(next)
    }, 0)
  }
  const [measuredFps, setMeasuredFps] = useState<number>(0)
  const [rafUnavailable, setRafUnavailable] = useState<boolean>(false)
  const scrollOffset = useRef(0)
  const readScrollOffset = useCallback(() => scrollOffset.current, [])
  const recordScroll = useCallback((event: ScrollEvent) => {
    scrollOffset.current = event.contentOffset.y
  }, [])

  // Measure live FPS via requestAnimationFrame (gracefully handle display-asleep CVDisplayLink errors).
  useEffect(() => {
    let active = true
    let rafId = 0
    let frames = 0
    let windowStart = 0
    let lastWall = 0

    const scheduleNext = () => {
      try {
        rafId = requestAnimationFrame(tick)
      } catch {
        setRafUnavailable(true)
      }
    }

    const tick = (frameTimestamp: number) => {
      if (!active) {
        return
      }
      const wall = performance.now()
      if (windowStart === 0) {
        windowStart = frameTimestamp
        lastWall = wall
      } else if (wall - lastWall >= 2) {
        frames += 1
        lastWall = wall
        const elapsed = frameTimestamp - windowStart
        if (elapsed >= 300) {
          setMeasuredFps(Math.round((frames * 1000) / elapsed))
          frames = 0
          windowStart = frameTimestamp
        }
      }
      scheduleNext()
    }
    scheduleNext()
    return () => {
      active = false
      if (rafId !== 0) {
        cancelAnimationFrame(rafId)
      }
    }
  }, [])

  const renderers: ListRenderers<InboxListTypes> = useMemo(
    () => ({
      section: ({ item }) => (
        <View
          style={{ background: theme.subtleBg }}
          layout={{
            flexDirection: 'row',
            justifyContent: 'space-between',
            alignItems: 'center',
            paddingVertical: 6,
            paddingHorizontal: 16,
          }}
        >
          <Text fontSize={11} fontWeight="semibold" color={theme.textSecondary}>
            {item.data.title}
          </Text>
          <Text fontSize={11} color={theme.textTertiary}>
            {item.data.subtitle}
          </Text>
        </View>
      ),
      message: ({ item }) => {
        const avatar = avatars[item.data.avatarIndex] ?? avatars[0]
        return (
          <View style={{ background: theme.cardBg }}>
            <View
              layout={{
                flexDirection: 'row',
                alignItems: 'flex-start',
                gap: 12,
                paddingVertical: 10,
                paddingHorizontal: 16,
              }}
            >
              <View layout={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingTop: 2 }}>
                <View
                  style={{
                    background: item.data.unread ? theme.accent : '#00000000',
                    cornerRadius: 4,
                  }}
                  layout={{ width: 8, height: 8, flexShrink: 0 }}
                />
                {avatar !== undefined ? (
                  <Image
                    image={avatar}
                    resizeMode="cover"
                    style={{ cornerRadius: 18 }}
                    layout={{ width: 36, height: 36, flexShrink: 0 }}
                  />
                ) : null}
              </View>
              <View layout={{ flex: 1, gap: 2 }}>
                <View layout={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                  <Text fontSize={13} fontWeight="semibold" color={theme.textPrimary} numberOfLines={1}>
                    {item.data.sender}
                  </Text>
                  <Text fontSize={11} color={theme.textTertiary}>
                    {item.data.timestamp}
                  </Text>
                </View>
                <Text fontSize={12} fontWeight="medium" color={theme.textPrimary} numberOfLines={1}>
                  {item.data.subject}
                </Text>
                <Text fontSize={12} color={theme.textSecondary} numberOfLines={2}>
                  {item.data.preview}
                </Text>
              </View>
            </View>
            <View style={{ background: theme.separator }} layout={{ height: 1, marginLeft: 72 }} />
          </View>
        )
      },
    }),
    [avatars, theme],
  )

  const isFiltered = searchQuery.trim() !== ''

  return (
    <View layout={{ flex: 1, padding: 22, gap: 12 }}>
      <SectionHeading
        title="Inbox"
        subtitle={
          isFiltered
            ? `Showing ${itemCount >= MAX_MATCHES ? 'the first ' : ''}${itemCount.toLocaleString()} matching messages for "${searchQuery.trim()}".`
            : `Sample mail inbox with 100,000 rows. Use the ${isMacOS() ? 'toolbar' : 'sidebar'} search field to filter.`
        }
        theme={theme}
        rightSlot={
          <View layout={{ flexDirection: 'row', gap: 8 }}>
            {isFiltered ? (
              <Button title="Clear Filter" onPress={onClearSearch} />
            ) : (
              <>
                <Button
                  title="Top"
                  onPress={() => {
                    jumpTo({ type: 'section', key: 'sec-0', alignment: 0 })
                  }}
                />
                <Button
                  title="Middle"
                  onPress={() => {
                    jumpTo({ type: 'section', key: 'sec-50000', alignment: 0.5 })
                  }}
                />
                <Button
                  title="End"
                  onPress={() => {
                    jumpTo({ type: 'message', key: 'msg-99999', alignment: 1 })
                  }}
                />
              </>
            )}
          </View>
        }
      />

      <View layout={{ flexDirection: 'row', gap: 10 }}>
        <MetricTile
          label="Measured FPS"
          value={measuredFps > 0 ? `${measuredFps} fps` : rafUnavailable ? 'Paused' : '…'}
          detail={rafUnavailable ? 'Display asleep' : undefined}
          theme={theme}
          accentColor={rafUnavailable ? theme.textSecondary : theme.success}
        />
        <ListMetrics theme={theme} itemCount={itemCount} readScrollOffset={readScrollOffset} />
      </View>

      <View
        style={{
          background: theme.cardBg,
          cornerRadius: 12,
          borderColor: theme.cardBorder,
        }}
        layout={{ flex: 1, overflow: 'hidden', borderWidth: 1 }}
      >
        <List
          dataSource={dataSource}
          renderers={renderers}
          onScroll={recordScroll}
          anchorItem={anchor}
          estimatedItemSize={76}
          contentPadding={{ top: 2, bottom: 8 }}
          showsVerticalScrollIndicator={true}
          showsHorizontalScrollIndicator={false}
          layout={{ flex: 1 }}
        />
      </View>
    </View>
  )
}
