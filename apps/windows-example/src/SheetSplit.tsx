import { useEffect } from 'react'
import { createSplitNavigator, NavigationContainer, useNavigation, useSplitView, type SplitNavigationProp } from 'nitro-ui-navigation'
import { renderRoot, Text, View, ViewController } from 'nitro-ui-renderer'
import { probeActions, probeState } from './probeState'
import { useExampleTheme } from './theme'

type SheetSplitParams = {
  SheetLibrary: undefined
  SheetItem: undefined
}

const Split = createSplitNavigator<SheetSplitParams>()

let presented: ViewController | undefined

/** Presents a view controller with a collapsed split navigator, so that its inspector shows in a sheet over that sheet. */
export function presentSheetSplit(over: ViewController): void {
  presented = new ViewController()
  renderRoot(
    <NavigationContainer>
      <Split.Navigator collapsed>
        <Split.Screen name="SheetLibrary" component={SheetLibrary} options={{ title: 'Sheet library' }} />
        <Split.Screen name="SheetItem" component={SheetItem} options={{ title: 'Sheet item', inspector: <SheetText text="Sheet inspector" /> }} />
      </Split.Navigator>
    </NavigationContainer>,
    presented,
  )
  over.present(presented, false, () => {})
}

/** Dismisses that controller with everything in it still mounted. */
export function dismissSheetSplit(): void {
  presented?.dismiss(false, () => {})
  presented = undefined
}

function SheetLibrary() {
  const navigation = useNavigation<SplitNavigationProp<SheetSplitParams>>()
  useEffect(() => {
    const record = () => {
      probeState.split.sheetRoutes = navigation.getState().routes.map((route) => route.name).join(',')
    }
    record()
    probeActions.sheetSplitPush = () => navigation.push('SheetItem')
    probeActions.sheetSplitPop = () => navigation.goBack()
    return navigation.addListener('state', record)
  }, [navigation])
  return <SheetText text="Sheet library" />
}

function SheetItem() {
  const split = useSplitView()
  useEffect(() => {
    probeActions.sheetSplitInspector = () => split.showInspector()
  }, [split])
  return <SheetText text="Sheet item" />
}

function SheetText({ text }: { text: string }) {
  const theme = useExampleTheme()
  return (
    <View style={{ background: theme.canvas }} layout={{ flex: 1, padding: 24 }}>
      <Text fontSize={16} color={theme.textStrong}>{text}</Text>
    </View>
  )
}
