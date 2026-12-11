import { useEffect, useMemo, useState } from 'react'
import { createListDataSource, List, Text, View, type ListItem, type ListRenderers, type ScrollEvent } from 'nitro-ui-renderer'
import { probeActions, probeState } from './probeState'
import { useExampleTheme } from './theme'

// Upstream's list-scroll-offset harness scene: 1000 rows of 64 points in a 320-point viewport, jumped around by anchors.
const itemSize = 64
const viewportSize = 320
const itemCount = 1000
const farIndex = 500

type SceneTypes = { row: { index: number } }
type Anchor = { type: 'row'; key: string; alignment: number }

const sceneItems: readonly ListItem<SceneTypes>[] = Array.from({ length: itemCount }, (_, index) => ({ key: `${index}`, type: 'row', data: { index: index } }))
const sceneRenderers: ListRenderers<SceneTypes> = {
  row: () => <View layout={{ width: itemSize, height: itemSize }} />,
}
/** The anchors by the number the self-test passes: none, the far row, the end, the start. */
const anchors: (Anchor | undefined)[] = [
  undefined,
  { type: 'row', key: `${farIndex}`, alignment: 0 },
  { type: 'row', key: `${itemCount - 1}`, alignment: 1 },
  { type: 'row', key: '0', alignment: 0 },
]

// A long list of self-sizing rows of two types, for recycling, animated changes, refresh and frame times.
const bigCount = 100_000

type BigTypes = { row: { n: number }; header: { title: string } }

function bigItem(n: number): ListItem<BigTypes> {
  return n % 50 === 0 ? { key: `h${n}`, type: 'header', data: { title: `Section ${n / 50 + 1}` } } : { key: `r${n}`, type: 'row', data: { n: n } }
}

let nextInserted = bigCount

/**
 * The List tab: upstream's harness scene (its anchors driven by the self-test) above a list of 100,000 rows the
 * self-test scrolls with the wheel, the keyboard and code, changes with animations, and refreshes.
 */
export function ListExample() {
  const theme = useExampleTheme()
  const [scene, setScene] = useState({ key: 0, horizontal: false, anchor: undefined as Anchor | undefined, shown: true })
  const sceneSource = useMemo(() => {
    const source = createListDataSource<SceneTypes>()
    source.replaceData(sceneItems)
    return source
    // A new source for each scene, as the harness's createScene makes one.
  }, [scene.key])
  const bigSource = useMemo(() => {
    const source = createListDataSource<BigTypes>()
    source.replaceData(Array.from({ length: bigCount }, (_, n) => bigItem(n)))
    return source
  }, [])
  const [refreshing, setRefreshing] = useState(false)

  useEffect(() => {
    probeActions.listScene = (horizontal = 0, anchor = 0) => {
      probeState.list.offsets = 0
      probeState.list.minX = 0
      probeState.list.minY = 0
      probeState.list.x = 0
      probeState.list.y = 0
      setScene((current) => ({ key: current.key + 1, horizontal: horizontal !== 0, anchor: anchors[anchor], shown: true }))
    }
    probeActions.listAnchor = (anchor = 0) => setScene((current) => ({ ...current, anchor: anchors[anchor] }))
    probeActions.listSceneShown = (shown = 1) => setScene((current) => ({ ...current, shown: shown !== 0 }))
    probeActions.listInsert = (index = 0) => bigSource.insertItem(index, { key: `i${nextInserted}`, type: 'row', data: { n: nextInserted++ } })
    probeActions.listRemove = (index = 0) => bigSource.removeItem(index)
    probeActions.listMove = (from = 0, to = 1) => bigSource.moveItem(from, to)
    probeActions.listUpdate = (index = 0) => {
      const item = bigSource.getItem(index)
      if (item.type === 'row') bigSource.updateItem(index, { ...item, data: { n: item.data.n + 1_000_000 } })
    }
    probeActions.listRefreshDone = () => setRefreshing(false)
    return () => {
      for (const name of ['listScene', 'listAnchor', 'listSceneShown', 'listInsert', 'listRemove', 'listMove', 'listUpdate', 'listRefreshDone']) {
        delete probeActions[name]
      }
    }
  }, [bigSource])
  useEffect(() => {
    probeState.list.count = bigSource.itemCount
    probeState.list.refreshing = refreshing
  })

  const onSceneScroll = (event: ScrollEvent) => {
    const { x, y } = event.contentOffset
    probeState.list.offsets++
    probeState.list.x = x
    probeState.list.y = y
    probeState.list.minX = Math.min(probeState.list.minX, x)
    probeState.list.minY = Math.min(probeState.list.minY, y)
  }
  const bigRenderers: ListRenderers<BigTypes> = useMemo(
    () => ({
      row: ({ item }) => (
        <View style={{ background: item.data.n % 2 === 0 ? theme.card : theme.canvas }} layout={{ paddingHorizontal: 16, paddingVertical: 8 + (item.data.n % 4) * 6, flexDirection: 'row', gap: 12 }}>
          <Text fontSize={14} color={theme.textStrong}>{`Row ${item.data.n}`}</Text>
          <Text fontSize={12} color={theme.textMuted}>{`height class ${item.data.n % 4}`}</Text>
        </View>
      ),
      header: ({ item }) => (
        <View style={{ background: theme.chip }} layout={{ paddingHorizontal: 16, paddingVertical: 6 }}>
          <Text fontSize={13} fontWeight="semibold" color={theme.textStrong}>{item.data.title}</Text>
        </View>
      ),
    }),
    [theme],
  )

  const sceneLayout = scene.horizontal ? { flex: 0, width: viewportSize, height: itemSize } : { flex: 0, width: viewportSize, height: viewportSize }
  return (
    <View style={{ background: theme.canvas }} layout={{ flex: 1, flexDirection: 'row', padding: 12, gap: 12 }}>
      {scene.shown ? (
        <View layout={{ flexDirection: 'column', gap: 8 }}>
          <Text fontSize={13} color={theme.textMuted}>{`Scene ${scene.key}${scene.horizontal ? ' (horizontal)' : ''}`}</Text>
          <View style={{ background: theme.card }} layout={{ flexDirection: 'column' }}>
            <List
              key={scene.key}
              dataSource={sceneSource}
              renderers={sceneRenderers}
              horizontal={scene.horizontal}
              anchorItem={scene.anchor}
              estimatedItemSize={itemSize}
              onScroll={onSceneScroll}
              layout={sceneLayout}
            />
          </View>
        </View>
      ) : null}
      <List
        dataSource={bigSource}
        renderers={bigRenderers}
        estimatedItemSize={44}
        refreshControl={{
          refreshing: refreshing,
          onRefresh: () => {
            probeState.list.refreshes++
            setRefreshing(true)
          },
        }}
        layout={{ flex: 1 }}
      />
    </View>
  )
}
