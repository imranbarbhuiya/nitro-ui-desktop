import { useEffect, useMemo } from 'react'
import { createStackNavigator, NavigationContainer, type StackNavigationProp } from 'nitro-ui-navigation'
import { List, ListDataSource, Text, TextInput, View, type ListRenderers, type TextInputRef } from 'nitro-ui-renderer'

type Routes = { ReflowHome: undefined; ReflowSheet: undefined }
const Stack = createStackNavigator<Routes>()

type RowTypes = {
  /** A row as tall as the text of the input in it. */
  input: { text: string }
  label: { text: string }
}

/** Rows below the input. More than the list shows once the input is one line tall. */
const labelRowCount = 80
/** Lines of text the input starts with: taller than the list, so no row below it is rendered. */
const inputLineCount = 60

const actions: Record<string, () => void> = {}
let input: TextInputRef | null = null

/** `'home'` starts on the list. `'sheet'` starts with the modal route already in the stack's first state. */
export type StackSheetFixtureMode = 'off' | 'home' | 'sheet'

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
  label: ({ item }) => (
    <View layout={{ height: 24, paddingHorizontal: 8, justifyContent: 'center' }}>
      <Text fontSize={12}>{item.data.text}</Text>
    </View>
  ),
}

function ReflowHome({ navigation }: { navigation: StackNavigationProp<Routes, 'ReflowHome'> }) {
  useEffect(() => {
    // One handler empties the input, which shrinks its row outside a React update, and opens a sheet, which is a
    // React update. The rows that the shrunk row brings into view have to be rendered after that update.
    actions.clearInputAndOpenSheet = () => {
      input?.setText('')
      navigation.navigate('ReflowSheet')
    }
    actions.closeSheet = () => navigation.popToTop()
  }, [navigation])
  const rows = useMemo(() => {
    const source = new ListDataSource<RowTypes>()
    const lines = Array.from({ length: inputLineCount }, (_, index) => `Line ${index + 1}`)
    source.replaceData(
      [
        { key: 'input', type: 'input', data: { text: lines.join('\n') } },
        ...Array.from({ length: labelRowCount }, (_, index) => ({
          key: `row-${index + 1}`,
          type: 'label' as const,
          data: { text: `Reflow row ${index + 1}` },
        })),
      ],
      false,
    )
    return source
  }, [])
  return (
    <View layout={{ flex: 1 }}>
      <List dataSource={rows} renderers={renderers} estimatedItemSize={24} layout={{ flex: 1 }} />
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
export function StackSheetFixture({ startsOnSheet }: { startsOnSheet: boolean }) {
  // What a deep link to the modal screen gives the stack as its first state.
  const initialState = startsOnSheet ? { index: 1, routes: [{ name: 'ReflowHome' }, { name: 'ReflowSheet' }] } : undefined
  return (
    <View layout={{ flex: 1 }}>
      <NavigationContainer initialState={initialState}>
        <Stack.Navigator initialRouteName="ReflowHome">
          <Stack.Screen name="ReflowHome" component={ReflowHome} options={{ title: 'Reflow Home' }} />
          <Stack.Screen name="ReflowSheet" component={ReflowSheet} options={{ title: 'Reflow Sheet', presentation: 'modal' }} />
        </Stack.Navigator>
      </NavigationContainer>
    </View>
  )
}
