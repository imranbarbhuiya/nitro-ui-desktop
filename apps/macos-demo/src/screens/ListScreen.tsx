import { useEffect, useMemo, useState } from 'react'
import {
  createListDataSource,
  Image,
  List,
  Text,
  View,
  type ListItem,
  type ListRenderers,
} from 'nitro-ui-renderer'
import { DemoButton, MetricTile, SectionHeading } from '../components/DemoPrimitives'
import { getNativeListMetrics, type NativeListMetrics } from '../host'
import type { DemoTheme } from '../theme'
import { getProceduralAvatarPool } from '../utils/avatars'

const TOTAL_ROWS = 100_000

type DemoListTypes = {
  section: { title: string; range: string }
  entry: {
    avatarIndex: number
    name: string
    role: string
    summary: string
    tag: string
    timestamp: string
  }
}

const authors = [
  'Amina Patel',
  'Liam Chen',
  'Sofia Lindholm',
  'Marcus Grant',
  'Yuki Takahashi',
  'Elena Novak',
  'Omar Hassan',
  'Clara Morales',
]

const roles = [
  'Renderer',
  'Layout',
  'AppKit',
  'TextKit',
  'Graphics',
  'Runtime',
]

const summaries = [
  'Verified O(log N) Fenwick offset query during live trackpad momentum scroll.',
  'Measured variable row self-sizing across window resize with zero blank frames and stable scroll anchor alignment.',
  'Recycled native AppKit cell container in place without tearing down the React portal root or allocating extra backing stores across 100,000 items.',
]

function build100kItems(): ListItem<DemoListTypes>[] {
  const items: ListItem<DemoListTypes>[] = []
  for (let i = 0; i < TOTAL_ROWS; i += 1) {
    if (i % 50 === 0) {
      items.push({
        key: `sec-${i}`,
        type: 'section',
        data: {
          title: `Batch #${Math.floor(i / 50) + 1}`,
          range: `Rows ${i + 1} – ${Math.min(TOTAL_ROWS, i + 50)}`,
        },
      })
    } else {
      const author = authors[i % authors.length] ?? 'Amina Patel'
      const role = roles[i % roles.length] ?? 'Renderer'
      const summary = summaries[i % summaries.length] ?? summaries[0] ?? ''
      const minute = String(i % 60).padStart(2, '0')
      const hour = String(9 + (Math.floor(i / 60) % 12)).padStart(2, '0')
      items.push({
        key: `row-${i}`,
        type: 'entry',
        data: {
          avatarIndex: i % 24,
          name: `${author} · #${i + 1}`,
          role: role,
          summary: summary,
          tag: `#${i + 1}`,
          timestamp: `${hour}:${minute}`,
        },
      })
    }
  }
  return items
}

export function ListScreen({ theme }: { theme: DemoTheme }) {
  const avatars = useMemo(() => getProceduralAvatarPool(), [])
  const dataSource = useMemo(() => {
    const ds = createListDataSource<DemoListTypes>()
    ds.replaceData(build100kItems(), false)
    return ds
  }, [])

  const [anchor, setAnchor] = useState<
    { type: 'section' | 'entry'; key: string; alignment?: number } | undefined
  >(undefined)
  const [measuredFps, setMeasuredFps] = useState<number>(0)
  const [nativeMetrics, setNativeMetrics] = useState<NativeListMetrics>({
    totalItems: TOTAL_ROWS,
    activeCells: 0,
    pooledCells: 0,
    liveCells: 0,
    scrollOffsetY: 0,
    maxScrollOffsetY: 0,
    firstVisibleRow: 0,
    lastVisibleRow: 0,
  })

  // Measure REAL FPS using requestAnimationFrame's CVDisplayLink frame timestamp.
  // Skip coalesced backlog ticks where consecutive wall-clock deltas are < 2 ms.
  useEffect(() => {
    let active = true
    let rafId = 0
    let frames = 0
    let windowStart = 0
    let lastWall = 0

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
          const fps = Math.round((frames * 1000) / elapsed)
          setMeasuredFps(fps)
          frames = 0
          windowStart = frameTimestamp
        }
      }
      rafId = requestAnimationFrame(tick)
    }
    rafId = requestAnimationFrame(tick)
    return () => {
      active = false
      cancelAnimationFrame(rafId)
    }
  }, [])

  // Poll REAL native live-cell count & scroll progress directly from NitroListDiagnostics.
  useEffect(() => {
    const sample = () => {
      setNativeMetrics(getNativeListMetrics())
    }
    sample()
    const timer = setInterval(sample, 160)
    return () => {
      clearInterval(timer)
    }
  }, [])

  const renderers: ListRenderers<DemoListTypes> = useMemo(
    () => ({
      section: ({ item }) => (
        <View
          style={{ background: theme.subtleBg }}
          layout={{
            flexDirection: 'row',
            justifyContent: 'space-between',
            alignItems: 'center',
            paddingVertical: 7,
            paddingHorizontal: 16,
          }}
        >
          <Text fontSize={12} fontWeight="bold" color={theme.textSecondary}>
            {item.data.title}
          </Text>
          <Text fontSize={11} color={theme.textTertiary}>
            {item.data.range}
          </Text>
        </View>
      ),
      entry: ({ item }) => {
        const avatar = avatars[item.data.avatarIndex] ?? avatars[0]
        return (
          <View style={{ background: theme.cardBg }}>
            <View
              layout={{
                flexDirection: 'row',
                alignItems: 'flex-start',
                gap: 12,
                paddingVertical: 11,
                paddingHorizontal: 16,
              }}
            >
              {avatar !== undefined ? (
                <Image
                  image={avatar}
                  resizeMode="cover"
                  style={{ cornerRadius: 20 }}
                  layout={{ width: 40, height: 40, flexShrink: 0 }}
                />
              ) : null}
              <View layout={{ flex: 1, gap: 4 }}>
                <View layout={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                  <View layout={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                    <Text fontSize={13} fontWeight="semibold" color={theme.textPrimary}>
                      {item.data.name}
                    </Text>
                    <View
                      style={{ background: theme.accentSoft, cornerRadius: 6 }}
                      layout={{ paddingVertical: 2, paddingHorizontal: 7 }}
                    >
                      <Text fontSize={10} fontWeight="semibold" color={theme.accent}>
                        {item.data.role}
                      </Text>
                    </View>
                  </View>
                  <Text fontSize={11} color={theme.textTertiary}>
                    {item.data.timestamp}
                  </Text>
                </View>
                <Text fontSize={12} color={theme.textSecondary}>
                  {item.data.summary}
                </Text>
              </View>
            </View>
            <View style={{ background: theme.separator }} layout={{ height: 1, marginLeft: 68 }} />
          </View>
        )
      },
    }),
    [avatars, theme],
  )

  const progressPct =
    nativeMetrics.maxScrollOffsetY > 0
      ? Math.min(100, Math.max(0, Math.round((nativeMetrics.scrollOffsetY / nativeMetrics.maxScrollOffsetY) * 100)))
      : 0

  return (
    <View layout={{ flex: 1, padding: 24, gap: 14 }}>
      <SectionHeading
        title="100,000-Row Recycling List"
        subtitle="Variable self-sizing rows with procedural avatars, Fenwick-tree indexing, and measured runtime telemetry."
        theme={theme}
        rightSlot={
          <View layout={{ flexDirection: 'row', gap: 8 }}>
            <DemoButton
              label="Top (#1)"
              compact={true}
              theme={theme}
              onPress={() => {
                setAnchor({ type: 'section', key: 'sec-0', alignment: 0 })
              }}
            />
            <DemoButton
              label="Middle (#50k)"
              compact={true}
              theme={theme}
              onPress={() => {
                setAnchor({ type: 'section', key: 'sec-50000', alignment: 0.5 })
              }}
            />
            <DemoButton
              label="End (#100k)"
              compact={true}
              theme={theme}
              onPress={() => {
                setAnchor({ type: 'entry', key: 'row-99999', alignment: 1 })
              }}
            />
          </View>
        }
      />

      <View layout={{ flexDirection: 'row', gap: 10 }}>
        <MetricTile
          label="Measured FPS"
          value={measuredFps > 0 ? `${measuredFps} fps` : '…'}
          detail="Live CVDisplayLink cadence"
          theme={theme}
          accentColor={theme.success}
        />
        <MetricTile
          label="Live Native Cells"
          value={String(nativeMetrics.liveCells)}
          detail={`${nativeMetrics.activeCells} active · ${nativeMetrics.pooledCells} pooled`}
          theme={theme}
          accentColor={theme.accent}
        />
        <MetricTile
          label="Visible Rows"
          value={
            nativeMetrics.firstVisibleRow >= 0
              ? `#${nativeMetrics.firstVisibleRow + 1}–${nativeMetrics.lastVisibleRow + 1}`
              : '—'
          }
          detail={`of ${nativeMetrics.totalItems.toLocaleString()} items`}
          theme={theme}
        />
        <MetricTile
          label="Scroll Position"
          value={`${progressPct}%`}
          detail={`${Math.round(nativeMetrics.scrollOffsetY).toLocaleString()} pt`}
          theme={theme}
        />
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
          anchorItem={anchor}
          estimatedItemSize={68}
          contentPadding={{ top: 4, bottom: 8 }}
          showsVerticalScrollIndicator={true}
          showsHorizontalScrollIndicator={false}
          layout={{ flex: 1 }}
        />
      </View>
    </View>
  )
}
