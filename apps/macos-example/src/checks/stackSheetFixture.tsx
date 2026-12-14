import { createContext, useContext, useEffect, useLayoutEffect, useMemo } from 'react'
import { createStackNavigator, NavigationContainer, type StackNavigationProp } from 'nitro-ui-navigation'
import { List, ListDataSource, Text, TextInput, View, type ListRenderers, type TextInputRef } from 'nitro-ui-renderer'

type Routes = { ReflowHome: undefined; ReflowSheet: undefined }
const Stack = createStackNavigator<Routes>()

type RowTypes = {
  /** A row as tall as the text of the input in it. */
  input: { text: string }
  label: { text: string }
  /** A label row that empties the input and opens the sheet when it mounts, once a check has asked it to. */
  presenter: { text: string }
}

/** Rows below the input. More than the list shows once the input is one line tall. */
const labelRowCount = 80
/** Lines of text the input starts with: taller than the list, so no row below it is rendered. */
const inputLineCount = 60
/**
 * The same for `'rowOpensSheet'`: shorter than the list, so some rows below the input are rendered. At 20 points a
 * line the input is 334 points tall, and the 400-point list renders rows down to 472 points. Row 8 starts at 502,
 * 30 points below that.
 */
const shortInputLineCount = 16
/** The list's height for `'rowOpensSheet'`, so the rows it renders don't depend on the window's size. */
const pinnedListHeight = 400
/**
 * The row that opens the sheet, for `'rowOpensSheet'`: below the rows the list renders at first, and within reach of
 * a short scroll. The list starts with the rows above it only. With every row there from the start, the list would
 * render this one too while it still takes the input's row to be one line tall.
 */
const presenterRowNumber = 8

const actions: Record<string, () => void> = {}
let input: TextInputRef | null = null
let opensSheetWhenRowMounts = false

/**
 * `'home'` starts on the list. `'sheet'` starts with the modal route already in the stack's first state.
 * `'rowOpensSheet'` starts on a list that gets a row which can open the sheet from its own mount.
 */
export type StackSheetFixtureMode = 'off' | 'home' | 'sheet' | 'rowOpensSheet'

const FixtureMode = createContext<StackSheetFixtureMode>('home')

declare global {
  var __nitroMountStackSheetFixture: ((mode: StackSheetFixtureMode) => void) | undefined
  var __nitroStackSheetFixture: { run: (action: string) => string } | undefined
}

globalThis.__nitroStackSheetFixture = {
  run: (action) => {
    const handler = actions[action]
    if (handler === undefined) return `error:missing action ${action}`
    handler()
    return 'ok'
  },
}

const renderers: ListRenderers<RowTypes> = {
  input: ({ item }) => (
    <TextInput
      ref={(ref) => {
        input = ref
      }}
      multiline={true}
      defaultValue={item.data.text}
      placeholder="Reflow input"
      layout={{ height: undefined, padding: 6, borderWidth: 1 }}
    />
  ),
  label: ({ item }) => <LabelRow text={item.data.text} />,
  presenter: ({ item }) => <PresenterRow text={item.data.text} />,
}

function LabelRow({ text }: { text: string }) {
  return (
    <View layout={{ height: 24, paddingHorizontal: 8, justifyContent: 'center' }}>
      <Text fontSize={12}>{text}</Text>
    </View>
  )
}

function PresenterRow({ text }: { text: string }) {
  // A layout effect runs inside the render the list asks for while it brings the row into view. The input's row has
  // to shrink while the sheet opens, so the input is emptied here: a layout request made before the scroll would run
  // with the row's own React update, ahead of the sheet.
  useLayoutEffect(() => {
    if (!opensSheetWhenRowMounts) return
    opensSheetWhenRowMounts = false
    actions.clearInputAndOpenSheet?.()
  }, [])
  return <LabelRow text={text} />
}

function ReflowHome({ navigation }: { navigation: StackNavigationProp<Routes, 'ReflowHome'> }) {
  const hasPresenterRow = useContext(FixtureMode) === 'rowOpensSheet'
  useEffect(() => {
    // One handler empties the input, which shrinks its row outside a React update, and opens a sheet, which is a
    // React update. The rows that the shrunk row brings into view have to be rendered after that update.
    actions.clearInputAndOpenSheet = () => {
      input?.setText('')
      navigation.navigate('ReflowSheet')
    }
    // The same from the mount of the row that the list renders next. The check scrolls the list to that row.
    actions.clearInputAndOpenSheetWhenRowMounts = () => {
      opensSheetWhenRowMounts = true
    }
    actions.closeSheet = () => navigation.popToTop()
    return () => {
      opensSheetWhenRowMounts = false
    }
  }, [navigation])
  const rows = useMemo(() => {
    const source = new ListDataSource<RowTypes>()
    const lineCount = hasPresenterRow ? shortInputLineCount : inputLineCount
    const lines = Array.from({ length: lineCount }, (_, index) => `Line ${index + 1}`)
    const items = (labelRows: number) => [
      { key: 'input', type: 'input' as const, data: { text: lines.join('\n') } },
      ...Array.from({ length: labelRows }, (_, index) => ({
        key: `row-${index + 1}`,
        type: hasPresenterRow && index + 1 === presenterRowNumber ? ('presenter' as const) : ('label' as const),
        data: { text: `Reflow row ${index + 1}` },
      })),
    ]
    source.replaceData(items(hasPresenterRow ? presenterRowNumber - 1 : labelRowCount), false)
    // By now the list has measured the input's row, and the rows this adds are all below the ones it renders.
    actions.addRowsBelow = () => source.replaceData(items(labelRowCount), false)
    return source
  }, [hasPresenterRow])
  return (
    <View layout={{ flex: 1 }}>
      <View layout={hasPresenterRow ? { height: pinnedListHeight } : { flex: 1 }}>
        <List dataSource={rows} renderers={renderers} estimatedItemSize={24} layout={{ flex: 1 }} />
      </View>
    </View>
  )
}

function ReflowSheet() {
  return (
    <View layout={{ flex: 1, padding: 16 }}>
      <Text fontSize={14}>Reflow sheet</Text>
    </View>
  )
}

/** A stack whose first screen is a list with a self-sizing input row, and a modal screen. */
export function StackSheetFixture({ mode }: { mode: StackSheetFixtureMode }) {
  // What a deep link to the modal screen gives the stack as its first state.
  const initialState = mode === 'sheet' ? { index: 1, routes: [{ name: 'ReflowHome' }, { name: 'ReflowSheet' }] } : undefined
  return (
    <FixtureMode value={mode}>
      <View layout={{ flex: 1 }}>
        <NavigationContainer initialState={initialState}>
          <Stack.Navigator initialRouteName="ReflowHome">
            <Stack.Screen name="ReflowHome" component={ReflowHome} options={{ title: 'Reflow Home' }} />
            <Stack.Screen name="ReflowSheet" component={ReflowSheet} options={{ title: 'Reflow Sheet', presentation: 'modal' }} />
          </Stack.Navigator>
        </NavigationContainer>
      </View>
    </FixtureMode>
  )
}
