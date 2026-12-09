# Agent-driven testing

Drive the macOS app from a coding agent or an end-to-end test through the accessibility tree, with agent-device or e2e.

NitroUI renders AppKit views that report themselves to macOS accessibility: a view with a tap gesture is a button named by the text inside it, `Text` is static text, a `TextInput` is a text field, and a `List` is a list of rows. Tools that read the accessibility tree can find those elements by role and name, press them, type into them, and read text back, the same way they drive other Mac apps.

## What the app needs

- **A name on everything you press.** A pressable view is named by the text inside it, such as `Increment Counter`, and that text isn't listed again on its own. Text in a pressable nested inside it, or in a control, text input, scroll view or list inside it, isn't part of its name. A pressable that doesn't take clicks, because it or a view around it has `isUserInteractionEnabled={false}`, is listed as a disabled button. A pressable with only an icon has no name, so tools can only reach it by position. Put text in it.
- **The build you mean.** Debug and Release builds share the bundle ID from [`bundleId`](configuration.md#bundleid), and so do other checkouts of the app. A tool that opens the app by bundle ID gets whichever copy macOS picks, so start the build you mean by its path, as below.
- **Accessibility permission** for the app that starts the tool, such as your terminal, IDE, or CI agent, in System Settings > Privacy & Security > Accessibility. Screenshots also need Screen Recording.

## agent-device

[agent-device](https://agent-device.dev) ([GitHub](https://github.com/callstack/agent-device)) is a CLI that lets coding agents read an app's accessibility tree as a short list of refs, act on those refs, and check the result. On macOS, use its native backend, which reads and drives the app through the accessibility API:

```sh
export AGENT_DEVICE_MACOS_APP_BACKEND=native
```

agent-device runs a background daemon that keeps the backend it started with, so set the variable before the first command.

Build the app, open the build you want, then attach to it by bundle ID:

```sh
bunx nitro-ui-macos build --release
open macos/build/release/MyApp.app
npx -y agent-device open com.example.myapp --platform macos --session myapp
```

Then read the tree and act on its refs. In the repository's example app, whose Counter screen has a count and a button:

```sh
npx -y agent-device snapshot -i --session myapp
# @e37 [text] "Count: 0"
# @e38 [button] "Increment Counter"
npx -y agent-device press @e38 --session myapp
npx -y agent-device snapshot -i --session myapp
# @e37 [text] "Count: 1"
```

| Command | What it does |
| --- | --- |
| `snapshot -i` | Lists the interactive elements and text, each with a ref such as `@e38`. Refs expire after an action; take a new snapshot. |
| `press @ref`, `press "Increment Counter"` | Clicks the element with that ref, or the one element with that name, such as a tab. |
| `fill @ref "text"` | Replaces the text in a text field. |
| `type " more"` | Types after the cursor in the focused field. |
| `scroll down`, `scroll up 0.5` | Scrolls a list. The number is a fraction of the list's height. |
| `close` | Ends the session and quits the app. |

The example app's Inputs tab, a text field in it, and its List tab:

```sh
npx -y agent-device press "Tab:Inputs" --session myapp
npx -y agent-device snapshot -i --session myapp
# @e27 [text-field] "Second single-line input" [editable]
npx -y agent-device fill @e27 "hello agent" --session myapp
npx -y agent-device type " more" --session myapp
npx -y agent-device press "Tab:List" --session myapp
npx -y agent-device scroll down --session myapp
npx -y agent-device close --session myapp
```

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
