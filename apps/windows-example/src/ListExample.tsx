import { type ReactNode, useEffect, useLayoutEffect, useMemo, useState } from 'react'
import {
  GestureRecognizerState,
  Image,
  List,
  ListDataSource,
  PanGestureRecognizer,
  TapGestureRecognizer,
  Text,
  TextInput,
  View,
  type ListItem,
  type ListRenderers,
  type ScrollEvent,
} from 'nitro-ui-renderer'
import { ImageFactory } from 'nitro-ui-renderer/hybrids'
import { probeActions, probeState } from './probeState'
import { useExampleTheme } from './theme'

// Upstream's list-scroll-offset harness scene: 1000 rows of 64 points in a 320-point viewport, jumped around by anchors.
const itemSize = 64
const viewportSize = 320
const itemCount = 1000
const farIndex = 500

/** `alt` rows render as `row` ones: a row changing between the two changes type, not size. */
type SceneTypes = { row: { index: number; size?: number }; alt: { index: number; size?: number } }
type Anchor = { type: 'row'; key: string; alignment: number }
type BigAnchor = { type: keyof BigTypes; key: string; alignment: number }

/**
 What the scene list shows, by the number the self-test passes: upstream's harness; rows whose render hides the list
 (the data source goes during a bind); 50,000 rows of height 0 between two short runs; 400 rows half a point high;
 long content anchored at the last row (400,000 rows of 44 points, 17.6 million points; 200,000 rows of 2,200, 440
 million); 300 self-sizing rows of 64 points estimated at 150 and 302 estimated at 24; 2,000 rows a tenth of a point
 high; 200,000 rows of 44 points (8.8 million, placed precisely); 4,000 rows half a point high (640 in view, over the
 cap on cells).
 */
type SceneKind = 'harness' | 'hides' | 'zero' | 'thin' | 'long44' | 'long440' | 'estHigh' | 'estLow' | 'tiny' | 'long8' | 'fine'
const sceneKinds: SceneKind[] = ['harness', 'hides', 'zero', 'thin', 'long44', 'long440', 'estHigh', 'estLow', 'tiny', 'long8', 'fine']
const longKinds: SceneKind[] = ['long44', 'long440', 'long8']

/** The estimated row size the scene list is given: far above or below the 64 points its rows measure, for two kinds. */
function estimateOf(kind: SceneKind): number {
  return kind === 'estHigh' ? 150 : kind === 'estLow' ? 24 : itemSize
}

function sceneItemsOf(kind: SceneKind): ListItem<SceneTypes>[] {
  const row = (index: number, height?: number): ListItem<SceneTypes> => ({ key: `${index}`, type: 'row', data: { index: index }, height: height })
  switch (kind) {
    case 'hides':
      return Array.from({ length: 30 }, (_, index) => row(index))
    case 'zero':
      return Array.from({ length: 50_020 }, (_, index) => row(index, index < 10 || index >= 50_010 ? 44 : 0))
    case 'thin':
      return Array.from({ length: 400 }, (_, index) => row(index, 0.5))
    case 'long44':
      return Array.from({ length: 400_000 }, (_, index) => row(index, 44))
    case 'long440':
      // The last ten 44 points high, so that several show at once.
      return Array.from({ length: 200_000 }, (_, index) => row(index, index < 199_990 ? 2_200 : 44))
    case 'estHigh':
      return Array.from({ length: 300 }, (_, index) => row(index))
    case 'estLow':
      return Array.from({ length: 302 }, (_, index) => row(index))
    case 'tiny':
      return Array.from({ length: 2_000 }, (_, index) => row(index, 0.1))
    case 'long8':
      return Array.from({ length: 200_001 }, (_, index) => row(index, 44))
    case 'fine':
      return Array.from({ length: 4_000 }, (_, index) => row(index, 0.5))
    default:
      return Array.from({ length: itemCount }, (_, index) => row(index))
  }
}

/**
 `count` rows with new keys and no extent of their own, as search results replacing the scene's rows: by the scene's
 estimate (24 points for estLow) they fit the viewport, and they measure 64.
 */
function shortItemsOf(count: number): ListItem<SceneTypes>[] {
  return Array.from({ length: count }, (_, index) => ({ key: `s${index}`, type: 'row', data: { index: index } }))
}

/** A row that hides the scene list from its layout effect, inside the bind that renders it (row 3). */
function HidingRow({ index, hide }: { index: number; hide: () => void }) {
  useLayoutEffect(() => {
    if (index === 3) hide()
  }, [index, hide])
  return <View layout={{ height: itemSize }} />
}

const sceneRenderers: ListRenderers<SceneTypes> = {
  row: ({ item }) => <View layout={{ width: itemSize, height: item.data.size ?? itemSize }} />,
  alt: ({ item }) => <View layout={{ width: itemSize, height: item.data.size ?? itemSize }} />,
}
/** The anchors by the number the self-test passes: none, the far row, the end, the start. */
const anchors: (Anchor | undefined)[] = [
  undefined,
  { type: 'row', key: `${farIndex}`, alignment: 0 },
  { type: 'row', key: `${itemCount - 1}`, alignment: 1 },
  { type: 'row', key: '0', alignment: 0 },
]

// A long list of self-sizing rows, for recycling, animated changes, refresh and frame times: a header every 50 rows,
// a text field in row 10 of each section, an image in row 25 (red and blue in turn), tappable rows in between.
const bigCount = 100_000

type BigTypes = { row: { n: number }; header: { title: string }; field: { n: number }; picture: { n: number } }

function bigItem(n: number): ListItem<BigTypes> {
  switch (n % 50) {
    case 0:
      return { key: `h${n}`, type: 'header', data: { title: `Section ${n / 50 + 1}` } }
    case 10:
      return { key: `f${n}`, type: 'field', data: { n: n } }
    case 25:
      return { key: `p${n}`, type: 'picture', data: { n: n } }
    default:
      return { key: `r${n}`, type: 'row', data: { n: n } }
  }
}

const red = ImageFactory.createBlankImage(40, 20, true, { r: 1, g: 0, b: 0, a: 1 })
const blue = ImageFactory.createBlankImage(40, 20, true, { r: 0, g: 0, b: 1, a: 1 })

/** A tappable row of the long list. */
function TapRow({ n, children }: { n: number; children: ReactNode }) {
  const gestures = useMemo(() => {
    const tap = new TapGestureRecognizer()
    tap.onTap = () => {
      probeState.list.taps++
      probeState.list.tapped = n
    }
    return [tap]
  }, [n])
  return <View gestureRecognizers={gestures}>{children}</View>
}

let nextInserted = bigCount
let nextSceneRow = 0

/**
 * The List tab: upstream's harness scene (its anchors driven by the self-test) above a list of 100,000 rows the
 * self-test scrolls with the wheel, the keyboard and code, changes with animations, and refreshes.
 */
export function ListExample() {
  const theme = useExampleTheme()
  const [scene, setScene] = useState({ key: 0, horizontal: false, anchor: undefined as Anchor | undefined, shown: true, kind: 'harness' as SceneKind, refresh: false })
  const [sceneWidth, setSceneWidth] = useState(viewportSize)
  const sceneSource = useMemo(() => {
    const source = new ListDataSource<SceneTypes>()
    source.replaceData(sceneItemsOf(scene.kind))
    return source
    // A new source for each scene, as the harness's createScene makes one.
  }, [scene.key, scene.kind])
  useEffect(() => {
    // A new version of a scene row that renders `size` points high (64 by default).
    probeActions.listSceneRowSize = (index = 0, size = itemSize) => {
      const item = sceneSource.getItem(index)
      sceneSource.updateItem(index, { ...item, data: { ...item.data, size: size } })
    }
    // A new row at `index`, `size` points high.
    probeActions.listSceneInsert = (index = 0, size = itemSize) => {
      sceneSource.insertItem(index, { key: `n${nextSceneRow++}`, type: 'row', data: { index: -1, size: size } })
    }
    // The row at `index` of the other type (rendered the same).
    probeActions.listSceneType = (index = 0) => {
      const item = sceneSource.getItem(index)
      sceneSource.updateItem(index, item.type === 'row' ? { key: item.key, type: 'alt', data: item.data } : { key: item.key, type: 'row', data: item.data })
    }
    // The scene's rows replaced by `count` short ones (shortItemsOf) in one snapshot.
    probeActions.listSceneReplace = (count = 10) => sceneSource.replaceData(shortItemsOf(count))
    return () => {
      delete probeActions.listSceneRowSize
      delete probeActions.listSceneInsert
      delete probeActions.listSceneType
      delete probeActions.listSceneReplace
    }
  }, [sceneSource])
  const hideScene = useMemo(
    () => () => {
      probeState.list.sceneHidden = true
      setScene((current) => ({ ...current, shown: false }))
    },
    [],
  )
  const hidingRenderers: ListRenderers<SceneTypes> = useMemo(
    () => ({
      row: ({ item }) => <HidingRow index={item.data.index} hide={hideScene} />,
      alt: ({ item }) => <HidingRow index={item.data.index} hide={hideScene} />,
    }),
    [hideScene],
  )
  const lineRenderers: ListRenderers<SceneTypes> = useMemo(
    () => ({
      row: ({ item }) => <View style={{ background: item.data.index % 2 === 0 ? theme.card : theme.chip }} layout={{ flex: 1 }} />,
      alt: ({ item }) => <View style={{ background: item.data.index % 2 === 0 ? theme.card : theme.chip }} layout={{ flex: 1 }} />,
    }),
    [theme],
  )
  const bigSource = useMemo(() => {
    const source = new ListDataSource<BigTypes>()
    source.replaceData(Array.from({ length: bigCount }, (_, n) => bigItem(n)))
    return source
  }, [])
  const [refreshing, setRefreshing] = useState(false)
  const [bigAnchor, setBigAnchor] = useState<BigAnchor | undefined>(undefined)
  const [bigRefresh, setBigRefresh] = useState(true)

  useEffect(() => {
    probeActions.listScene = (horizontal = 0, anchor = 0) => {
      probeState.list.offsets = 0
      probeState.list.minX = 0
      probeState.list.minY = 0
      probeState.list.x = 0
      probeState.list.y = 0
      setScene((current) => ({ key: current.key + 1, horizontal: horizontal !== 0, anchor: anchors[anchor], shown: true, kind: 'harness', refresh: false }))
    }
    probeActions.listSceneKind = (kind = 0) => {
      const sceneKind = sceneKinds[kind] ?? 'harness'
      probeState.list.sceneHidden = false
      const last = sceneItemsOf(sceneKind).length - 1
      const anchor: Anchor | undefined = longKinds.includes(sceneKind) ? { type: 'row', key: `${last}`, alignment: 1 } : undefined
      setScene((current) => ({ key: current.key + 1, horizontal: false, anchor: anchor, shown: true, kind: sceneKind, refresh: false }))
    }
    probeActions.listBigAnchor = (on = 1) => {
      const last = bigSource.getItem(bigSource.itemCount - 1)
      setBigAnchor(on !== 0 ? { type: last.type, key: last.key, alignment: 1 } : undefined)
    }
    probeActions.listBigRefresh = (on = 1) => setBigRefresh(on !== 0)
    probeActions.listTypedReset = () => {
      probeState.list.typed = ''
    }
    probeActions.listAnchor = (anchor = 0) => setScene((current) => ({ ...current, anchor: anchors[anchor] }))
    probeActions.listSceneShown = (shown = 1) => setScene((current) => ({ ...current, shown: shown !== 0 }))
    probeActions.listSceneRefresh = (on = 1) => setScene((current) => ({ ...current, refresh: on !== 0 }))
    probeActions.listSceneWidth = (width = viewportSize) => setSceneWidth(width)
    // The data source changes without a render, so the count the self-test reads is set here too, not only after one.
    probeActions.listInsert = (index = 0) => {
      bigSource.insertItem(index, { key: `i${nextInserted}`, type: 'row', data: { n: nextInserted++ } })
      probeState.list.count = bigSource.itemCount
    }
    probeActions.listRemove = (index = 0) => {
      bigSource.removeItem(index)
      probeState.list.count = bigSource.itemCount
    }
    probeActions.listMove = (from = 0, to = 1) => bigSource.moveItem(from, to)
    probeActions.listUpdate = (index = 0) => {
      const item = bigSource.getItem(index)
      if (item.type === 'row') bigSource.updateItem(index, { ...item, data: { n: item.data.n + 1_000_000 } })
    }
    probeActions.listRefreshDone = () => setRefreshing(false)
    return () => {
      for (const name of [
        'listScene',
        'listSceneKind',
        'listBigAnchor',
        'listBigRefresh',
        'listTypedReset',
        'listAnchor',
        'listSceneShown',
        'listSceneRefresh',
        'listSceneWidth',
        'listInsert',
        'listRemove',
        'listMove',
        'listUpdate',
        'listRefreshDone',
      ]) {
        delete probeActions[name]
      }
    }
  }, [bigSource])
  useEffect(() => {
    probeState.list.count = bigSource.itemCount
    probeState.list.refreshing = refreshing
    probeState.list.bigAnchored = bigAnchor !== undefined
  })
  // A pan around the long list: a sideways touch drag on its rows is the pan's (the list scrolls vertically only).
  const listPan = useMemo(() => {
    const names: Record<GestureRecognizerState, string> = {
      [GestureRecognizerState.Possible]: 'possible',
      [GestureRecognizerState.Began]: 'began',
      [GestureRecognizerState.Changed]: 'changed',
      [GestureRecognizerState.Ended]: 'ended',
      [GestureRecognizerState.Cancelled]: 'cancelled',
      [GestureRecognizerState.Failed]: 'failed',
    }
    const pan = new PanGestureRecognizer()
    pan.onPan = (recognizer) => {
      if (recognizer.state === GestureRecognizerState.Changed) return
      const name = names[recognizer.state]
      probeState.list.pan = probeState.list.pan === '' ? name : `${probeState.list.pan},${name}`
    }
    return [pan]
  }, [])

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
        <TapRow n={item.data.n}>
          <View style={{ background: item.data.n % 2 === 0 ? theme.card : theme.canvas }} layout={{ paddingHorizontal: 16, paddingVertical: 8 + (item.data.n % 4) * 6, flexDirection: 'row', gap: 12 }}>
            <Text fontSize={14} color={theme.textStrong}>{`Row ${item.data.n}`}</Text>
            <Text fontSize={12} color={theme.textMuted}>{`height class ${item.data.n % 4}`}</Text>
          </View>
        </TapRow>
      ),
      field: ({ item }) => (
        <View layout={{ paddingHorizontal: 16, paddingVertical: 6 }}>
          <TextInput
            placeholder={`Field ${item.data.n}`}
            onTextChanged={(change) => {
              probeState.list.typed += `${item.data.n}:${change.text};`
            }}
          />
        </View>
      ),
      picture: ({ item }) => (
        <View layout={{ paddingHorizontal: 16, paddingVertical: 6, flexDirection: 'row', gap: 12 }}>
          <Image image={item.data.n % 100 === 25 ? red : blue} layout={{ width: 40, height: 20 }} />
          <Text fontSize={12} color={theme.textMuted}>{`Picture ${item.data.n}`}</Text>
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

  const sceneLayout = scene.horizontal ? { flex: 0, width: viewportSize, height: itemSize } : { flex: 0, width: sceneWidth, height: viewportSize }
  return (
    <View style={{ background: theme.canvas }} layout={{ flex: 1, flexDirection: 'row', padding: 12, gap: 12 }}>
      {scene.shown ? (
        <View layout={{ flexDirection: 'column', gap: 8 }}>
          <Text fontSize={13} color={theme.textMuted}>{`Scene ${scene.key}${scene.horizontal ? ' (horizontal)' : ''}`}</Text>
          <View style={{ background: theme.card }} layout={{ flexDirection: 'column' }}>
            <List
              key={scene.key}
              dataSource={sceneSource}
              renderers={
                scene.kind === 'hides' ? hidingRenderers : scene.kind === 'harness' || scene.kind === 'estHigh' || scene.kind === 'estLow' ? sceneRenderers : lineRenderers
              }
              horizontal={scene.horizontal}
              anchorItem={scene.anchor}
              estimatedItemSize={estimateOf(scene.kind)}
              onScroll={onSceneScroll}
              refreshControl={
                scene.refresh
                  ? {
                      refreshing: false,
                      onRefresh: () => {
                        probeState.list.sceneRefreshes++
                      },
                    }
                  : undefined
              }
              layout={sceneLayout}
            />
          </View>
        </View>
      ) : null}
      <View gestureRecognizers={listPan} layout={{ flex: 1, flexDirection: 'column' }}>
      <List
        dataSource={bigSource}
        renderers={bigRenderers}
        estimatedItemSize={44}
        anchorItem={bigAnchor}
        refreshControl={
          bigRefresh
            ? {
                refreshing: refreshing,
                onRefresh: () => {
                  probeState.list.refreshes++
                  setRefreshing(true)
                },
              }
            : undefined
        }
        layout={{ flex: 1 }}
      />
      </View>
    </View>
  )
}
