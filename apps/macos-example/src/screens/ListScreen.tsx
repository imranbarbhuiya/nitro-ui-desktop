import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  createListDataSource,
  List,
  ScrollView,
  ScrollViewContent,
  TapGestureRecognizer,
  Text,
  View,
  type ListItem,
  type ListRenderers,
  type ScrollEvent,
} from 'nitro-ui-renderer'
import { useExampleTheme } from '../theme'

type SampleRowTypes = {
  header: { title: string }
  card: { title: string; subtitle: string; badge: string; lines: number }
}

type ListRowTypes = SampleRowTypes & {
  /** A row with an explicit height, which may be 0 (a collapsed row). */
  fixed: { label: string }
  /** A self-sizing row that shrinks to no height after it mounts. */
  shrinking: { label: string }
}

type HorizontalTypes = {
  pill: { label: string; color: string }
}

function makeSampleItems(count: number): ListItem<SampleRowTypes>[] {
  const items: ListItem<SampleRowTypes>[] = []
  for (let index = 0; index < count; index += 1) {
    if (index % 25 === 0) {
      items.push({
        key: `h-${index}`,
        type: 'header',
        data: { title: `Section ${Math.floor(index / 25) + 1}` },
      })
    } else {
      const lines = (index % 3) + 1
      let subtitle = `Variable row #${index}`
      if (lines === 2) {
        subtitle = `Variable row #${index} with a second line of detail text to exercise dynamic self-sizing.`
      } else if (lines === 3) {
        subtitle = `Variable row #${index} with three lines of descriptive text that wraps across width changes and window resizes on macOS AppKit.`
      }
      items.push({
        key: `r-${index}`,
        type: 'card',
        data: {
          title: `Row ${index}`,
          subtitle: subtitle,
          badge: `#${index}`,
          lines: lines,
        },
      })
    }
  }
  return items
}

/** Rows with explicit heights: `runs` lists `[count, height]` in order. Row `n` has the key `f-n`. */
function makeFixedItems(runs: readonly (readonly [number, number])[]): ListItem<ListRowTypes>[] {
  const items: ListItem<ListRowTypes>[] = []
  for (const [count, height] of runs) {
    for (let added = 0; added < count; added += 1) {
      const index = items.length
      items.push({ key: `f-${index}`, type: 'fixed', height: height, data: { label: `Fixed ${index}` } })
    }
  }
  return items
}

let unmeasuredBatch = 0

/** One-line cards under keys no earlier batch used, so the list has no measured size for them. */
function makeUnmeasuredItems(count: number): ListItem<ListRowTypes>[] {
  unmeasuredBatch += 1
  const items: ListItem<ListRowTypes>[] = []
  for (let index = 0; index < count; index += 1) {
    items.push({
      key: `u-${unmeasuredBatch}-${index}`,
      type: 'card',
      data: { title: `Unmeasured ${index}`, subtitle: `Row #${index}`, badge: `#${index}`, lines: 1 },
    })
  }
  return items
}

function makeShrinkingItems(count: number): ListItem<ListRowTypes>[] {
  const items: ListItem<ListRowTypes>[] = []
  for (let index = 0; index < count; index += 1) {
    items.push({ key: `s-${index}`, type: 'shrinking', data: { label: `Shrinking ${index}` } })
  }
  return items
}

/** Starts 36 points tall and drops to no height on a later turn, like a row that dismisses itself. */
function ShrinkingRow({ label }: { label: string }) {
  const [height, setHeight] = useState(36)
  useEffect(() => {
    const timer = setTimeout(() => {
      setHeight(0)
    }, 0)
    return () => {
      clearTimeout(timer)
    }
  }, [])
  return (
    <View style={{ background: '#fef3c7' }} layout={{ height: height, overflow: 'hidden', paddingHorizontal: 14 }}>
      <Text fontSize={12} color="#92400e">
        {label}
      </Text>
    </View>
  )
}

function makeHorizontalItems(count: number): ListItem<HorizontalTypes>[] {
  const palette = ['#2563eb', '#0ea5e9', '#7c3aed', '#059669', '#d97706', '#dc2626']
  const items: ListItem<HorizontalTypes>[] = []
  for (let index = 0; index < count; index += 1) {
    const color = palette[index % palette.length] ?? '#2563eb'
    items.push({
      key: `hp-${index}`,
      type: 'pill',
      width: 112 + (index % 3) * 24,
      data: { label: `H-Item ${index + 1}`, color: color },
    })
  }
  return items
}

export interface ListBridgeApi {
  insertFirst: () => void
  updateFirst: () => void
  moveFirstToThird: () => void
  removeFirst: () => void
  setAnchor: (type: 'header' | 'card' | 'fixed' | undefined, key: string | undefined, alignment?: number) => void
  setRefreshing: (refreshing: boolean) => void
  loadBulk: (count: number) => void
  /** Replaces the rows with explicit-height rows, `[count, height]` per run; a height of 0 collapses the run. */
  loadFixedRows: (runs: readonly (readonly [number, number])[], animated?: boolean) => void
  /** Replaces the rows with `count` self-sizing rows that shrink to no height after they mount. */
  loadShrinkingRows: (count: number) => void
  /** Makes `count` self-sizing rows the list has never measured, and returns the last one's key. */
  prepareUnmeasuredRows: (count: number) => string
  /** Replaces the rows with the ones `prepareUnmeasuredRows` made. */
  loadPreparedRows: () => void
  setEstimatedItemSize: (size: number) => void
  getItemCount: () => number
  getFirstKey: () => string
  getRefreshCount: () => number
  resetRefreshCount: () => void
  /** Passes `onScroll` to the vertical List, or removes it. */
  setScrollEventsEnabled: (enabled: boolean) => void
  /** The content offsets reported since the last call, as JSON. */
  takeScrollEvents: () => string
}

let listScrollEvents: ScrollEvent['contentOffset'][] = []

function recordListScrollEvent(event: ScrollEvent) {
  listScrollEvents.push(event.contentOffset)
}

declare global {
  var __nitroListBridge: ListBridgeApi | undefined
  var __nitroMountListBench: ((count: number) => void) | undefined
}

function ActionChip({ label, onPress }: { label: string; onPress: () => void }) {
  const gestures = useMemo(() => {
    const tap = new TapGestureRecognizer()
    tap.onTap = () => {
      onPress()
    }
    return [tap]
  }, [onPress])

  return (
    <View
      style={{ background: '#e2e8f0', cornerRadius: 6 }}
      layout={{ paddingVertical: 5, paddingHorizontal: 10 }}
      gestureRecognizers={gestures}
    >
      <Text fontSize={12} fontWeight="semibold" color="#0f172a">
        {label}
      </Text>
    </View>
  )
}

export function ListScreen() {
  const theme = useExampleTheme()
  const dataSource = useMemo(() => {
    const ds = createListDataSource<ListRowTypes>()
    ds.replaceData(makeSampleItems(60), false)
    return ds
  }, [])

  const horizontalSource = useMemo(() => {
    const ds = createListDataSource<HorizontalTypes>()
    ds.replaceData(makeHorizontalItems(40), false)
    return ds
  }, [])

  const [anchorItem, setAnchorItem] = useState<
    { type: 'header' | 'card' | 'fixed'; key: string; alignment?: number } | undefined
  >(undefined)
  const [refreshing, setRefreshing] = useState(false)
  const [estimatedItemSize, setEstimatedItemSize] = useState(56)
  const [status, setStatus] = useState('Items: 60')
  const [mutationSeq, setMutationSeq] = useState(1)
  const refreshCountRef = useRef(0)
  const [scrollEventsEnabled, setScrollEventsEnabled] = useState(false)
  const preparedRowsRef = useRef<ListItem<ListRowTypes>[]>([])

  const insertFirst = useCallback(() => {
    const seq = mutationSeq
    setMutationSeq((value) => value + 1)
    dataSource.insertItem(0, {
      key: `ins-${seq}`,
      type: 'card',
      data: {
        title: `Inserted ${seq}`,
        subtitle: `Animated insert at top (#${seq})`,
        badge: 'NEW',
        lines: 1,
      },
    })
    setStatus(`Items: ${dataSource.itemCount} (inserted ins-${seq})`)
  }, [dataSource, mutationSeq])

  const updateFirst = useCallback(() => {
    if (dataSource.itemCount === 0) {
      return
    }
    const existing = dataSource.getItem(0)
    if (existing.type === 'card') {
      dataSource.updateItem(0, {
        key: existing.key,
        type: 'card',
        data: {
          title: `${existing.data.title} [Updated]`,
          subtitle: 'Updated in place with extra height for self-sizing verification.',
          badge: 'UPD',
          lines: 2,
        },
      })
    } else if (existing.type === 'header') {
      dataSource.updateItem(0, {
        key: existing.key,
        type: 'header',
        data: { title: `${existing.data.title} [Updated]` },
      })
    }
    setStatus(`Items: ${dataSource.itemCount} (updated 0)`)
  }, [dataSource])

  const moveFirstToThird = useCallback(() => {
    if (dataSource.itemCount < 4) {
      return
    }
    dataSource.moveItem(0, 3)
    setStatus(`Items: ${dataSource.itemCount} (moved 0->3)`)
  }, [dataSource])

  const removeFirst = useCallback(() => {
    if (dataSource.itemCount === 0) {
      return
    }
    dataSource.removeItem(0)
    setStatus(`Items: ${dataSource.itemCount} (removed 0)`)
  }, [dataSource])

  const loadBulk = useCallback(
    (count: number) => {
      dataSource.replaceData(makeSampleItems(count), false)
      setStatus(`Items: ${dataSource.itemCount}`)
    },
    [dataSource],
  )

  const loadFixedRows = useCallback(
    (runs: readonly (readonly [number, number])[], animated = false) => {
      dataSource.replaceData(makeFixedItems(runs), animated)
      setStatus(`Items: ${dataSource.itemCount}`)
    },
    [dataSource],
  )

  const loadShrinkingRows = useCallback(
    (count: number) => {
      dataSource.replaceData(makeShrinkingItems(count), false)
      setStatus(`Items: ${dataSource.itemCount}`)
    },
    [dataSource],
  )

  useEffect(() => {
    globalThis.__nitroListBridge = {
      insertFirst: insertFirst,
      updateFirst: updateFirst,
      moveFirstToThird: moveFirstToThird,
      removeFirst: removeFirst,
      setAnchor: (type, key, alignment) => {
        if (type === undefined || key === undefined) {
          setAnchorItem(undefined)
        } else {
          setAnchorItem({ type: type, key: key, alignment: alignment })
        }
      },
      setRefreshing: (next) => {
        setRefreshing(next)
      },
      loadBulk: loadBulk,
      loadFixedRows: loadFixedRows,
      loadShrinkingRows: loadShrinkingRows,
      prepareUnmeasuredRows: (count) => {
        preparedRowsRef.current = makeUnmeasuredItems(count)
        return preparedRowsRef.current.at(-1)?.key ?? ''
      },
      loadPreparedRows: () => {
        dataSource.replaceData(preparedRowsRef.current, false)
        setStatus(`Items: ${dataSource.itemCount}`)
      },
      setEstimatedItemSize: setEstimatedItemSize,
      getItemCount: () => dataSource.itemCount,
      getFirstKey: () => (dataSource.itemCount > 0 ? dataSource.getItem(0).key : ''),
      getRefreshCount: () => refreshCountRef.current,
      resetRefreshCount: () => {
        refreshCountRef.current = 0
      },
      setScrollEventsEnabled: setScrollEventsEnabled,
      takeScrollEvents: () => {
        const taken = JSON.stringify(listScrollEvents)
        listScrollEvents = []
        return taken
      },
    }
    return () => {
      globalThis.__nitroListBridge = undefined
    }
  }, [dataSource, insertFirst, loadBulk, loadFixedRows, loadShrinkingRows, moveFirstToThird, removeFirst, updateFirst])

  const renderers: ListRenderers<ListRowTypes> = useMemo(
    () => ({
      header: ({ item }) => (
        <View
          style={{ background: '#e2e8f0' }}
          layout={{ paddingVertical: 8, paddingHorizontal: 14 }}
        >
          <Text fontSize={12} fontWeight="bold" color="#334155">
            {item.data.title}
          </Text>
        </View>
      ),
      card: ({ item, index }) => (
        <View
          style={{
            background: index % 2 === 0 ? '#ffffff' : '#f8fafc',
          }}
        >
          <View
            layout={{
              paddingVertical: 10,
              paddingHorizontal: 14,
              gap: 4,
            }}
          >
            <View layout={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
              <Text fontSize={14} fontWeight="semibold" color="#0f172a">
                {item.data.title}
              </Text>
              <Text fontSize={11} fontWeight="medium" color="#2563eb">
                {item.data.badge}
              </Text>
            </View>
            <Text fontSize={12} color="#475569">
              {item.data.subtitle}
            </Text>
          </View>
          <View style={{ background: '#e2e8f0' }} layout={{ height: 1 }} />
        </View>
      ),
      fixed: ({ item, index }) => (
        <View
          style={{ background: index % 2 === 0 ? '#ecfeff' : '#cffafe' }}
          layout={{ flex: 1, justifyContent: 'center', paddingHorizontal: 14, overflow: 'hidden' }}
        >
          <Text fontSize={12} color="#155e75">
            {item.data.label}
          </Text>
        </View>
      ),
      shrinking: ({ item }) => <ShrinkingRow key={item.key} label={item.data.label} />,
    }),
    [],
  )

  const horizontalRenderers: ListRenderers<HorizontalTypes> = useMemo(
    () => ({
      pill: ({ item }) => (
        <View layout={{ paddingRight: 8, height: 56, justifyContent: 'center' }}>
          <View
            style={{ background: item.data.color, cornerRadius: 10 }}
            layout={{ flex: 1, justifyContent: 'center', alignItems: 'center', paddingHorizontal: 12 }}
          >
            <Text fontSize={12} fontWeight="semibold" color="#ffffff">
              {item.data.label}
            </Text>
          </View>
        </View>
      ),
    }),
    [],
  )

  const refreshControl = useMemo(
    () => ({
      refreshing: refreshing,
      onRefresh: () => {
        refreshCountRef.current += 1
        setStatus(`Items: ${dataSource.itemCount} (refreshed #${refreshCountRef.current})`)
        setRefreshing(false)
      },
      progressViewOffset: 8,
      tintColor: '#2563eb',
    }),
    [dataSource, refreshing],
  )

  return (
    <View layout={{ flex: 1, padding: 14, gap: 10 }}>
      <View layout={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
        <Text fontSize={15} fontWeight="bold" color={theme.textStrong}>
          AppKit Recycling ListView
        </Text>
        <Text fontSize={12} color={theme.textMuted}>
          {status}
        </Text>
      </View>

      <View layout={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
        <ActionChip label="Insert" onPress={insertFirst} />
        <ActionChip label="Update" onPress={updateFirst} />
        <ActionChip label="Move 0->3" onPress={moveFirstToThird} />
        <ActionChip label="Remove" onPress={removeFirst} />
        <ActionChip
          label="Anchor Mid"
          onPress={() => {
            setAnchorItem({ type: 'card', key: 'r-30', alignment: 0.5 })
          }}
        />
        <ActionChip
          label="Toggle Refresh"
          onPress={() => {
            setRefreshing((value) => !value)
          }}
        />
      </View>

      <List
        dataSource={dataSource}
        renderers={renderers}
        anchorItem={anchorItem}
        estimatedItemSize={estimatedItemSize}
        contentPadding={{ top: 8, bottom: 12, left: 6, right: 6 }}
        refreshControl={refreshControl}
        onScroll={scrollEventsEnabled ? recordListScrollEvent : undefined}
        showsVerticalScrollIndicator={true}
        showsHorizontalScrollIndicator={false}
        style={{ background: '#ffffff', cornerRadius: 10, borderColor: '#cbd5e1' }}
        layout={{ flex: 1, borderWidth: 1 }}
      />

      <ScrollView
        showsVerticalScrollIndicator={true}
        showsHorizontalScrollIndicator={false}
        contentInsetAdjustmentBehavior="never"
        style={{ background: '#ffffff', cornerRadius: 10, borderColor: '#cbd5e1' }}
        layout={{ height: 120, borderWidth: 1 }}
      >
        <ScrollViewContent layout={{ padding: 10, gap: 8 }}>
          <Text fontSize={11} fontWeight="semibold" color="#475569">
            Horizontal List Nested Inside Vertical ScrollView
          </Text>
          <View layout={{ height: 60 }}>
            <List
              dataSource={horizontalSource}
              renderers={horizontalRenderers}
              horizontal={true}
              estimatedItemSize={120}
              contentPadding={{ left: 4, right: 8 }}
              showsHorizontalScrollIndicator={true}
              showsVerticalScrollIndicator={false}
              layout={{ flex: 1 }}
            />
          </View>
          <View style={{ background: '#f1f5f9', cornerRadius: 6 }} layout={{ height: 56, justifyContent: 'center', paddingHorizontal: 10 }}>
            <Text fontSize={12} color="#334155">
              Outer ScrollView Footer Row 1
            </Text>
          </View>
          <View style={{ background: '#e2e8f0', cornerRadius: 6 }} layout={{ height: 56, justifyContent: 'center', paddingHorizontal: 10 }}>
            <Text fontSize={12} color="#334155">
              Outer ScrollView Footer Row 2
            </Text>
          </View>
        </ScrollViewContent>
      </ScrollView>
    </View>
  )
}

export function ListBenchScreen({ count }: { count: number }) {
  const dataSource = useMemo(() => {
    const ds = createListDataSource<SampleRowTypes>()
    ds.replaceData(makeSampleItems(count), false)
    return ds
  }, [count])

  const renderers: ListRenderers<SampleRowTypes> = useMemo(
    () => ({
      header: ({ item }) => (
        <View
          style={{ background: '#e2e8f0' }}
          layout={{ paddingVertical: 8, paddingHorizontal: 14 }}
        >
          <Text fontSize={12} fontWeight="bold" color="#334155">
            {item.data.title}
          </Text>
        </View>
      ),
      card: ({ item, index }) => (
        <View
          style={{
            background: index % 2 === 0 ? '#ffffff' : '#f8fafc',
          }}
        >
          <View
            layout={{
              paddingVertical: 10,
              paddingHorizontal: 14,
              gap: 4,
            }}
          >
            <View layout={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
              <Text fontSize={14} fontWeight="semibold" color="#0f172a">
                {item.data.title}
              </Text>
              <Text fontSize={11} fontWeight="medium" color="#2563eb">
                {item.data.badge}
              </Text>
            </View>
            <Text fontSize={12} color="#475569">
              {item.data.subtitle}
            </Text>
          </View>
          <View style={{ background: '#e2e8f0' }} layout={{ height: 1 }} />
        </View>
      ),
    }),
    [],
  )

  return (
    <View layout={{ flex: 1 }}>
      <List
        dataSource={dataSource}
        renderers={renderers}
        estimatedItemSize={56}
        contentPadding={{ top: 6, bottom: 6, left: 6, right: 6 }}
        showsVerticalScrollIndicator={true}
        showsHorizontalScrollIndicator={false}
        style={{ background: '#ffffff' }}
        layout={{ flex: 1 }}
      />
    </View>
  )
}
