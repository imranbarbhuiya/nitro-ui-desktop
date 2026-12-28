# Widgets

Add widgets to your app, on the Mac desktop, in Notification Center and on the Windows Widgets Board, written in TypeScript and JSX.

Widgets use [`nitro-ui-widgets`](https://www.npmjs.com/package/nitro-ui-widgets), and the same `*.widget.tsx` files work on iOS, macOS and Windows. For a Mac, `build` turns them into a WidgetKit extension inside the `.app`, so there is no Xcode target to add. macOS 13 shows widgets in Notification Center, and macOS 14 or newer also on the desktop. For Windows, see [On Windows](#on-windows).

## Add a widget

1. Install the package, at the NitroUI version you use:

   ```sh
   bun add nitro-ui-widgets@0.8.0
   ```

2. Create a `widgets/` directory with a `tsconfig.json`, so its JSX compiles against `nitro-ui-widgets` instead of React:

   ```json
   {
     "extends": "nitro-ui-cli/tsconfig.json",
     "compilerOptions": { "jsxImportSource": "nitro-ui-widgets" },
     "include": ["."]
   }
   ```

3. Write the widget in `widgets/focus.widget.tsx`:

   ```tsx
   import { Column, DateText, defineWidget, Spacer, Text, Widgets } from 'nitro-ui-widgets'

   interface Focus {
     streak: number
     /** When the running session ends, in milliseconds since the Unix epoch. */
     endsAt: number | null
   }

   const empty: Focus = { streak: 0, endsAt: null }

   function isFocus(value: unknown): value is Focus {
     return typeof value === 'object' && value !== null && 'streak' in value && 'endsAt' in value
   }

   export default defineWidget<Focus>({
     kind: 'focus',
     displayName: 'Focus',
     description: 'Your streak, and the session that is running.',
     families: ['small', 'medium'],
     background: '#14161B',
     placeholder: empty,
     timeline() {
       const stored = Widgets.getData('focus')
       return { entries: [{ date: new Date(), data: isFocus(stored) ? stored : empty }], refresh: 'never' }
     },
     render({ streak, endsAt }) {
       return (
         <Column alignment="start" fillWidth fillHeight>
           <Text size={13} weight="semibold" color="#FFFFFF">{`${streak} days`}</Text>
           <Spacer />
           {endsAt === null
             ? <Text size={30} weight="bold" color="#FFFFFF">Ready</Text>
             : <DateText date={new Date(endsAt)} format="timer" size={30} weight="bold" color="#4AE168" />}
         </Column>
       )
     },
   })
   ```

4. Run `bun run macos`, then add the widget from the widget gallery. On macOS 14 or newer, right-click the desktop and choose Edit Widgets. On macOS 13, open Notification Center and choose Edit Widgets.

The build reads `kind`, `displayName`, `description`, `families` and `background` without running the file, so write them as literals. Each file has one widget as its default export, and each `kind` must be unique. To keep widgets in another directory, set [`widgets`](configuration.md#appjson) in `app.json`.

## Update it from the app

Store data for a widget's `kind`, and the system asks the widget for a new timeline:

```ts
import { Widgets } from 'nitro-ui-widgets'

export function startSession(streak: number) {
  Widgets.setData('focus', { streak: streak, endsAt: Date.now() + 25 * 60_000 })
}
```

| Call | What it does |
| --- | --- |
| `Widgets.setData(kind, data)` | Stores JSON for the widget and reloads it. |
| `Widgets.getData(kind)` | Reads that data in the app or in `timeline()`. It returns `unknown`, because an older version of your app may have written it. |
| `Widgets.removeData(kind)` | Removes the data and reloads the widget. |
| `Widgets.reloadTimelines(kind)`, `Widgets.reloadAllTimelines()` | Ask for new timelines without changing the data. |
| `Widgets.getPlacedWidgets()` | Lists the widgets the user placed, with their sizes. |

A countdown doesn't need updates from the app: `DateText` with the `timer` or `relative` format keeps counting on screen.

## Support several sizes

List the sizes in `families`, and choose a layout in `render` from its second argument:

```tsx
render(data, { family, size }) {
  if (family === 'small') return <Streak data={data} />
  return <Weeks data={data} width={size.width - 32} />
}
```

macOS shows `small`, `medium`, `large` and, from macOS 14, `extraLarge`. The `accessory` families are for the iPhone Lock Screen and Apple Watch: macOS leaves them out, and a widget with only those is skipped with a warning.

## Lay it out

Widgets don't run React: there is no state and there are no effects. `render` returns a tree of these views for each timeline entry:

| View | What it draws |
| --- | --- |
| `Column`, `Row`, `Box` | Children in a column, in a row, or on top of each other |
| `Text`, `DateText` | Text, or a date, time or countdown that updates itself |
| `Icon` | An SF Symbol, as `image={{ sfSymbol: 'flame.fill' }}` |
| `Spacer` | The space left between its neighbours |
| `Link` | Children that open a URL, in medium and larger widgets |

See the [`nitro-ui-widgets` guide](https://www.npmjs.com/package/nitro-ui-widgets) for every prop.

## Show later content

`timeline()` can return several entries with their own dates, and `refresh` says when macOS asks again: `'atEnd'`, `'never'` or a `Date`. It can be `async`, and has 10 seconds to return, or 2 seconds for the gallery's preview. A widget that uses `fetch` gets network access.

```ts
async timeline() {
  const response = await fetch('https://example.com/forecast.json')
  const hours = await response.json()
  return { entries: toEntries(hours), refresh: 'atEnd' }
}
```

## Open the app from a widget

A click opens the app. To open a screen, set `scheme` in `app.json`, and give the entry a `url` such as `'/sessions/42'`. In medium and larger widgets, wrap views in `Link` for more than one target. The build registers the scheme on macOS, unless your `Info.plist` already has `CFBundleURLTypes`, and the MSIX registers it on Windows.

Read the link in the app with [`DesktopApp.onOpenUrl`](desktop-apis/app.md#files-and-urls-opened-with-the-app), or with `useWindowScene()`, whose `initialURLs` and `addOnOpenURLListener` also work on iOS.

If the app is already open, a click brings its window to the front and gives it the link. On Windows, a link opened from anywhere else, such as a browser, starts another copy unless the app uses [`requestSingleInstanceLock`](desktop-apis/app.md).

## Where the data is stored

On a Mac, the app stores widget data in `~/Library/Application Support/<bundleId>/NitroWidgets/`, and the build lets the widget read that folder and no other. There is nothing to set up. Widgets can't write there, so call `setData` and `removeData` in the app. Calling them in a widget throws, on Windows too.

A sandboxed app, such as one for the Mac App Store, shares the data through an App Group instead. Set [`appGroup`](configuration.md#appgroup) and build with `package --sign`, because macOS opens a group only to apps signed by its team.

## Ship it

`build --release` and [`package`](building-and-distributing.md) include the extension, and `package --sign` signs it before the app. Nothing else changes in your release.

Fast Refresh doesn't reach widgets. Run `bun run macos` again after you change one.

Widgets can't import packages that need the app's UI, such as `nitro-ui-renderer` or `nitro-links`. The build stops and names them.

## On Windows

Windows 11 shows widgets on the Widgets Board (Win+W). They need an MSIX, because Windows reads widgets only from an installed package:

```sh
bunx nitro-ui-windows package --format msix --test-cert
```

Install it, open the board, choose Add widgets and pick yours. A zip or folder build leaves the widgets out, and `Widgets.getPlacedWidgets()` returns an empty list there.

Your files need no changes, but a widget looks and updates a little differently:

- **Sizes:** `small`, `medium` and `large`. All three are equally wide and differ in height, so `small` is a wide strip rather than a square. Lay out from `size` instead of fixed numbers.
- **Countdowns:** `DateText` changes once a minute and shows "24m" instead of "24:51".
- **Symbols:** common SF Symbols appear as the matching Segoe Fluent icon. One without a match stays blank, and the log says which.
- **Background:** the widget's `background` also fills the title bar Windows puts above it. Without one, the board's own color shows.
- **Preview:** `package` draws each widget for the Add widgets dialog, from the entries `timeline()` returns when `isPreview` is true. Package on the architecture you build for, or the dialog shows your app's logo.
- **Links:** a click opens the app, and `Link` works in `medium` and `large`.

To look at every size without installing anything, let a build draw them into a folder as PNG files, in light and dark:

```powershell
windows\build\Release\MyApp.exe -NitroUIWidgetPreview C:\widget-previews
```

If an installed widget stays empty, read `%LOCALAPPDATA%\Packages\<package family>\LocalState\NitroWidgets\provider.log`, which has the widget's errors and `console` output.
