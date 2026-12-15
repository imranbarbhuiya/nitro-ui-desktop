# Agent-driven testing

Drive the macOS app from a coding agent or an end-to-end test through the accessibility tree, with e2e, Argent, agent-device or Appium.

NitroUI renders AppKit views that report themselves to macOS accessibility: a view with a tap gesture is a button named by the text inside it, `Text` is static text, a `TextInput` is a text field, and a `List` is a list of rows. Tools that read the accessibility tree can find those elements by role and name, press them, type into them, and read text back, the same way they drive other Mac apps.

## What the app needs

- **A name on everything you press.** A pressable view is named by the text inside it, such as `Increment Counter`, and that text isn't listed again on its own. Text in a pressable nested inside it, or in a control, text input, scroll view or list inside it, isn't part of its name. A pressable that doesn't take clicks, because it or a view around it has `isUserInteractionEnabled={false}`, is listed as a disabled button. A pressable with only an icon has no name, so tools can only reach it by position. Put text in it.
- **The build you mean.** Debug and Release builds share the bundle ID from [`bundleId`](configuration.md#bundleid), and so do other checkouts of the app. A tool that opens the app by bundle ID gets whichever copy macOS picks, so start the build you mean by its path, as below.
- **Accessibility permission**, for e2e and agent-device, for the app that starts the tool, such as your terminal, IDE, or CI agent, in System Settings > Privacy & Security > Accessibility. Screenshots also need Screen Recording. Argent needs neither, and Appium has [its own setup](#appium).

## e2e

[e2e](https://github.com/e2e-inc/e2e) runs end-to-end tests written against `screen` and `expect`, and its desktop engine, `@e2e-dev/desktop`, drives native macOS apps through the accessibility tree. **The desktop engine is experimental**: its options and behavior can change in any release, so pin it to an exact version. It runs on macOS 13 or newer.

```sh
npm install --save-dev --save-exact e2e @e2e-dev/desktop
npx e2e doctor
```

`e2e doctor` checks the driver, the Accessibility and Screen Recording permissions, and the app path.

```ts title="e2e.config.ts"
import type { E2EConfig } from 'e2e'
import { desktop } from '@e2e-dev/desktop'

export default {
  targets: [{ name: 'mac', engine: desktop(), app: { appPath: 'macos/build/release/MyApp.app' } }],
} satisfies E2EConfig
```

```ts title="tests/counter.e2e.ts"
import { test } from '@e2e-dev/desktop'
import { expect } from 'e2e'

test('increments the counter', async ({ app, screen }) => {
  await app.open()
  await expect(screen.getByText('Count: 0')).toBeVisible()
  await screen.getByRole('button', 'Increment Counter').tap()
  await expect(screen.getByText('Count: 1')).toBeVisible()
})
```

```sh
npx e2e run
```

`app.open()` launches the build at `appPath` and quits it when the test ends. A copy of the app you opened yourself is left alone.

## Argent

[Argent](https://argent.swmansion.com) ([docs](https://docs.swmansion.com/argent/docs/features/mac-apps/), [GitHub](https://github.com/software-mansion/argent)) is a CLI and MCP server that lets coding agents read an app's accessibility tree, click and type in it, and take screenshots.

| | Argent on macOS |
| --- | --- |
| How it drives the app | On macOS it starts the app itself and loads a library into it, so it needs no Accessibility or Screen Recording permission and leaves your pointer and the frontmost app alone. |
| Needs | macOS 14.4 or newer and Node 22.18 or newer. |
| Tested with | Argent 0.38.0 on macOS 27. |
| License | The library and its helper tools are proprietary binaries from Software Mansion; the rest of Argent is Apache-2.0. |

```sh
npm install --save-dev --save-exact @swmansion/argent
```

Three things to know before the first run:

- **Setup.** `argent init` also registers the MCP server with your editors and installs agent skills; the commands below need only the CLI.
- **Telemetry is on by default.** Turn it off with `DO_NOT_TRACK=1`, or with `npx argent telemetry disable`, which writes to your user config (add `--scope project` to write a `.argent/config.json` you can commit).
- **A server keeps running.** The first `argent run` starts a background tool-server that keeps running; stop it with `npx argent server stop`.

Build the app, then let Argent start the build you mean by its path. A Debug build needs `-NitroUINoDevServer YES` to run without a dev server. The device ID is `macos-app-` and the bundle ID:

```sh
bunx nitro-ui-macos build
export ARGENT_UDID=macos-app-com.example.myapp
npx argent run boot-device --macosAppPath "$PWD/macos/build/debug/MyApp.app" --macosAppArgs -NitroUINoDevServer --macosAppArgs YES
```

Then read the tree and click a point from it. Points are fractions of the window, so read them from a fresh `describe` after the layout changes. In the repository's example app:

```sh
npx argent run describe
# AXStaticText "Count: 0" @(0.5,0.608)
# AXButton "Increment Counter" [clickable] @(0.394,0.709)
npx argent run gesture-tap --x 0.394 --y 0.709
npx argent run await-ui-element --condition exists --selector-json '{"text":"Count: 1"}'
```

| Command | What it does |
| --- | --- |
| `describe` | Lists the elements of the app's frontmost window with their names and the point to click. Open menus and context menus are listed too. |
| `gesture-tap --x --y` | Clicks that point of the window. |
| `await-ui-element --condition exists --selector-json '{"text":"…"}'` | Waits until an element whose name or value contains the text appears. The match is case-insensitive and partial, so `Count` also matches `Tab:Counter`. |
| `keyboard --text "…"`, `keyboard --key command+a` | Types into the focused field, or presses a key. Click the field first. |
| `menu-bar --action list`, `menu-bar --action choose --path Actions --path "Ping from Menu"` | Lists or chooses the app's menu bar items, including menus set with the desktop menu APIs. |
| `screenshot --out shot.png` | Saves a PNG of the app window. |
| `run-sequence` | Runs several steps in one call, such as opening a context menu and choosing an item before anything else closes it. |

The example app's Inputs tab and a text field in it, then quitting the app. The points come from `describe` in the example app at its default window size; read your own:

```sh
npx argent run describe                          # the point of "Tab:Inputs"
npx argent run gesture-tap --x 0.508 --y 0.099
npx argent run describe                          # the point of the second single-line input
npx argent run gesture-tap --x 0.5 --y 0.586
npx argent run keyboard --text "hello agent"
npx argent run screenshot --out inputs.png
npx argent run menu-bar --action choose --path MyApp --path "Quit MyApp"
```

> [!WARNING]
> Argent can't drive a build signed with the hardened runtime, which `package --sign` produces; `boot-device` refuses it. Debug builds and `build --release` builds, which are signed without it, work.

Other limits:

- It drives only a copy it started. While another copy with the same bundle ID runs, such as one you opened yourself or another checkout's build, `boot-device` and `describe` refuse. Quit that copy first.
- `describe` lists one window at a time: a new window, such as one from `DesktopWindow`, replaces the main window in the tree until it closes.
- `fill` and `terminate-app` aren't supported for Mac apps. Select the text with `keyboard --key command+a` and type over it, and quit through the menu bar.
- A real click elsewhere closes an open menu, so open a context menu and choose its item in one `run-sequence`.

## agent-device

[agent-device](https://agent-device.dev) ([GitHub](https://github.com/callstack/agent-device)) is a CLI that lets coding agents read an app's accessibility tree as a short list of refs, act on those refs, and check the result. Since 0.22, macOS support is a separate plugin; install it with the same version as the CLI. Tested with agent-device 0.22.0 and `@agent-device/macos` 0.22.0.

```sh
npx -y agent-device@0.22.0 plugins add @agent-device/macos@0.22.0
```

On macOS, use its native backend, which reads and drives the app through the accessibility API:

```sh
export AGENT_DEVICE_MACOS_APP_BACKEND=native
```

agent-device runs a background daemon that keeps the backend and plugins it started with, so install the plugin and set the variable before the first command, or run `npx -y agent-device@0.22.0 daemon stop` after changing either.

Build the app, open the build you want, then attach to it by bundle ID:

```sh
bunx nitro-ui-macos build --release
open macos/build/release/MyApp.app
npx -y agent-device@0.22.0 open com.example.myapp --platform macos --session myapp
```

Then read the tree and act on its refs. In the repository's example app, whose Counter screen has a count and a button:

```sh
npx -y agent-device@0.22.0 snapshot -i --session myapp
# @e21 [text] "Count: 0"
# @e22 [button] "Increment Counter"
npx -y agent-device@0.22.0 press @e22 --session myapp
npx -y agent-device@0.22.0 snapshot -i --session myapp
# @e21 [text] "Count: 1"
```

| Command | What it does |
| --- | --- |
| `snapshot -i` | Lists the interactive elements and text, each with a ref such as `@e22`. Refs expire after an action; take a new snapshot. |
| `press @ref`, `press "Increment Counter"` | Clicks the element with that ref, or the one element with that name, such as a tab. |
| `fill @ref "text"` | Replaces the text in a text field. |
| `type " more"` | Types after the cursor in the focused field. |
| `scroll down`, `scroll up 0.5` | Scrolls a list. The number is a fraction of the list's height. |
| `close` | Ends the session and quits the app. |

The example app's Inputs tab, a text field in it, and its List tab:

```sh
npx -y agent-device@0.22.0 press "Tab:Inputs" --session myapp
npx -y agent-device@0.22.0 snapshot -i --session myapp
# @e27 [text-field] "Second single-line input" [editable]
npx -y agent-device@0.22.0 fill @e27 "hello agent" --session myapp
npx -y agent-device@0.22.0 type " more" --session myapp
npx -y agent-device@0.22.0 press "Tab:List" --session myapp
npx -y agent-device@0.22.0 scroll down --session myapp
npx -y agent-device@0.22.0 close --session myapp
```

## Appium

[Appium](https://appium.io) drives the app from any WebDriver client through its [Mac2 driver](https://appium.github.io/appium-mac2-driver/), which runs on Apple's XCTest. Tested with Appium 4.1.0, the Mac2 driver 5.3.0 and WebdriverIO 10.1.0 on macOS 27 with Xcode 27.2. It needs Xcode itself, not only the command line tools.

```sh
npm install --save-dev --save-exact appium webdriverio
npx appium driver install mac2
npx appium driver doctor mac2
```

macOS asks for your password to turn on UI Automation when the first session starts. On a CI machine, `automationmodetool enable-automationmode-without-authentication` turns that prompt off. The driver's [setup guide](https://appium.github.io/appium-mac2-driver/latest/getting-started/) also has you give Xcode Helper the Accessibility permission.

Build the app, then start the server, which listens on port 4723:

```sh
bunx nitro-ui-macos build --release
npx appium
```

The first session builds the driver's test runner with Xcode, which took about a minute here. Later sessions start in a few seconds.

```js title="tests/counter.mjs"
import { remote } from 'webdriverio'

const driver = await remote({
  hostname: '127.0.0.1',
  port: 4723,
  capabilities: {
    platformName: 'mac',
    'appium:automationName': 'mac2',
    'appium:bundleId': 'com.example.myapp',
    'appium:appPath': `${process.cwd()}/macos/build/release/MyApp.app`,
  },
})
try {
  const byLabel = (text) => driver.$(`-ios predicate string:label == "${text}"`)
  await byLabel('Count: 0').waitForExist()
  await byLabel('Increment Counter').click()
  await byLabel('Count: 1').waitForExist()
} finally {
  await driver.deleteSession()
}
```

```sh
node tests/counter.mjs
```

`appium:appPath` picks the build when several share the bundle ID. Ending the session quits the app. A Debug build needs `'appium:arguments': ['-NitroUINoDevServer', 'YES']` to run without a dev server.

NitroUI views have a label but no accessibility identifier, so find them by label with a predicate string, a class chain or XPath. The `accessibility id`, `id` and `name` strategies, such as `$('~Increment Counter')`, match the identifier and find nothing.

| In the app | Element in Appium |
| --- | --- |
| A pressable view | `XCUIElementTypeButton`, with the text inside it as its `label` |
| `Text` | `XCUIElementTypeStaticText`, with the text as its `label` and `value` |
| `TextInput` | `XCUIElementTypeTextField`, with its placeholder as its `label` and the text as its `value` |
| A `List` row | `XCUIElementTypeTableRow` |
| The window | `XCUIElementTypeWindow`, with its title as its `title` |
| The menu bar | `XCUIElementTypeMenuBarItem` and, once a menu is open, `XCUIElementTypeMenuItem`, each with a `title` |

The example app's Inputs tab and a text field in it, then its List tab:

```js
await byLabel('Tab:Inputs').click()
const field = await byLabel('Second single-line input')
await field.setValue('hello')
await driver.execute('macos: keys', { keys: [' ', 'a', 'p', 'p', 'i', 'u', 'm'] })
await field.getAttribute('value') // 'hello appium'

await byLabel('Tab:List').click()
const row = await driver.$('-ios class chain:**/XCUIElementTypeTableRow[2]')
await driver.execute('macos: scroll', { elementId: row.elementId, deltaX: 0, deltaY: -400 })
await byLabel('Row 8').waitForExist()
```

Limits:

- Appium moves the real pointer to click and brings the app to the front, so leave the Mac alone while a test runs.
- `setValue` replaces the text in a field, and so did `addValue` here. To type after the cursor, send `macos: keys`. A key with a modifier is `{ key: 'a', modifierFlags: 1 << 4 }`, which is Command-A.
- A `List` has no scroll view element of its own. Scroll it by one of its rows, as above.
