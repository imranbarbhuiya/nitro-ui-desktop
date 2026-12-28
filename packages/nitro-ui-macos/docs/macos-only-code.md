# macOS-only code

Run code only on macOS while the same `src/` tree keeps building for Windows, iOS and Android.

For code shared across all four platforms, use the [guards from `nitro-ui-desktop`](#guard-nitro-ui-desktop). Use `isDesktopSupported()` for shared desktop APIs and `isMacOS()` for AppKit.

## Branch on the platform

For an app targeting macOS, iOS and Android, import `Platform` from `nitro-ui-macos`. Its types include `'macos'`. The equivalent export from `nitro-ui-windows` covers Windows, iOS and Android. Each wrapper reports `'ios'` for the other desktop platform.

```tsx
import { Platform } from 'nitro-ui-macos'
import { Text, View } from 'nitro-ui-renderer'

const contentPadding = Platform.select({
  ios: 16,
  android: 16,
  macos: 24,
})

export function Header({ title }: { title: string }) {
  return (
    <View layout={{ padding: contentPadding }}>
      <Text fontSize={Platform.OS === 'macos' ? 22 : 28} fontWeight="bold">
        {title}
      </Text>
    </View>
  )
}
```

On macOS, `Platform.select` returns the `macos` value. When you leave out `macos`, it returns the `ios` value, so code written for iOS works on macOS unchanged.

`Platform` from `nitro-ui-core` also returns `'macos'` in a macOS build, but its TypeScript type doesn't include `'macos'`. Import from `nitro-ui-macos` so comparisons like `Platform.OS === 'macos'` type-check.

### Types

```ts
type PlatformOS = 'ios' | 'android' | 'macos'

interface MacOSPlatform {
  readonly OS: PlatformOS
  select<IOS, Android>(values: { ios: IOS; android: Android }): IOS | Android
  select<IOS, Android, MacOS>(values: { ios: IOS; android: Android; macos: MacOS }): IOS | Android | MacOS
  select<IOS, Android, MacOS>(values: { ios: IOS; android: Android; macos?: MacOS }): IOS | Android | MacOS
}

const Platform: MacOSPlatform
```

`ios` and `android` are required in every `select` call. `macos` is optional.

## How `Platform` resolves

- **macOS.** `nitro-ui-macos start` and `build` preload a bundler transform. It replaces `Platform.OS` with `'macos'` and replaces each `Platform.select({ ... })` call with the `macos` value, or the `ios` value when there is no `macos` key. Branches for other platforms are removed from the bundle. The transform also replaces the runtime `Platform` module in `nitro-ui-core`, so code the transform can't rewrite, such as `Platform.select(values)` with a variable, still returns the macOS value. This applies to `Platform` imported from `nitro-ui-macos` or `nitro-ui-core`.
- **iOS and Android.** The bundler runs unchanged. `Platform` from `nitro-ui-macos` calls `nitro-ui-core`, which returns `'ios'` or `'android'`.

The native platform value inside the macOS app stays `ios`, so the NitroUI dev server protocol keeps working. Always read the platform from `Platform.OS` in JavaScript.

### Rules the transform enforces

The bundle fails to build with one of these errors when a `Platform.select` call breaks a rule:

```text
Platform.OS can't be used inside Platform.select. Use the value for each platform instead.
Platform.select calls can't be nested. Use a single Platform.select instead.
```

```ts
// Fails: Platform.OS inside Platform.select
const label = Platform.select({ ios: Platform.OS, android: 'Android', macos: 'Mac' })

// Fails: nested Platform.select
const size = Platform.select({ ios: Platform.select({ ios: 1, android: 2 }), android: 2 })

// Works
const deviceName = Platform.select({ ios: 'iPhone', android: 'Android', macos: 'Mac' })
```

The transform only rewrites a `Platform.select` call whose argument is a single object literal with plain keys. Computed keys, spreads, getters, setters, and methods fall through to the runtime `Platform.select`, which returns the same values.

## Platform files

Import a file without its platform suffix, and each bundle picks the most specific one. For `import { Header } from './Header'`, a macOS bundle takes the first of these that exists:

1. `Header.macos.tsx`
2. `Header.desktop.tsx`, which Windows bundles use too
3. `Header.ios.tsx`, as `Platform.select` also falls back to its `ios` value
4. `Header.tsx`

The suffix counts before the extension, so `Header.macos.ts` wins over `Header.tsx`. Windows bundles look for `.windows` in place of `.macos`. iOS and Android bundles ignore the desktop files, so keep a plain `Header.tsx`, or both `Header.ios.tsx` and `Header.android.tsx`, for them. TypeScript also needs one of those: it checks the import against the plain file, or against the suffixes in `moduleSuffixes` in your `tsconfig.json`.

For a small difference, `Platform.OS`, `Platform.select`, or the guards below are simpler than a second file.

## Guard `nitro-ui-desktop`

Importing `nitro-ui-desktop` in shared code is safe on iOS and Android. Loading the package doesn't look up any native object. Native calls check the platform and throw or return a rejected promise on mobile.

```text
DesktopMenu.setApplicationMenu is not supported on platform 'ios'.
DesktopApp.getActivationPolicy is only supported on macOS (current platform: 'android').
```

Rendering a [native control](controls/index.md) such as `Button` on Windows, iOS or Android fails when NitroUI creates the view. These controls require AppKit.

Guard AppKit controls and macOS features with `isMacOS()`. These include activation policy, named pasteboards, Dock menus, tray titles, SF Symbols and the [`'copy'` cursor](desktop-apis/interactions.md#cursors).

```tsx
import { Button, DesktopApp, isDesktopSupported, isMacOS } from 'nitro-ui-desktop'
import { Text, View } from 'nitro-ui-renderer'

export function updateBadge(unread: number) {
  if (!isDesktopSupported()) return
  DesktopApp.setDockBadge(unread > 0 ? String(unread) : '')
}

export function InboxHeader({ onRefresh }: { onRefresh: () => void }) {
  return (
    <View layout={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
      <Text fontWeight="semibold">Inbox</Text>
      {isMacOS() ? <Button title="Refresh" symbolName="arrow.clockwise" onPress={onRefresh} /> : null}
    </View>
  )
}
```

### Guard types

```ts
function isDesktopSupported(): boolean
function isMacOS(): boolean
function assertDesktopSupported(feature: string): void
function assertMacOSSupported(feature: string): void
```

| Function | Returns or does |
| --- | --- |
| `isDesktopSupported()` | `true` on macOS and Windows. |
| `isMacOS()` | `true` on macOS. Use it for features that only exist on macOS, such as the Dock menu, activation policy and SF Symbol icons. |
| `assertDesktopSupported(feature)` | Throws `` `${feature} is not supported on platform '<os>'.` `` when `isDesktopSupported()` is `false`. |
| `assertMacOSSupported(feature)` | Throws `` `${feature} is only supported on macOS (current platform: '<os>').` `` when `isMacOS()` is `false`. |

Use `isDesktopSupported()` for calls shared by macOS and Windows, such as `DesktopApp.getLocale()`, `DesktopShell.openUrl()`, `getDesktopClipboard()`, `DesktopShortcuts.register()`, `createDesktopWindow()`, `DesktopMenu.setApplicationMenu()`, `new DesktopTray()`, `DesktopDialog.showOpenDialog()`, `DesktopNotifications.show()` and `attachDesktopInteraction()`. See [Desktop APIs](desktop-apis/index.md) for platform differences.

## Guard native modules that macOS skips

`prepare` skips native modules that don't support macOS, such as a module that imports `UIKit`. See [Native modules](native-modules.md). Its native object isn't in the macOS app, so a module that looks it up when it's imported throws on macOS as soon as the import runs.

If your app uses `nitro-ui-desktop`, skip the mobile-only call on both desktop platforms.

```ts
import { isDesktopSupported } from 'nitro-ui-desktop'

export function playHaptic(): void {
  if (isDesktopSupported()) return
  // Call the iOS- and Android-only module here.
}
```

The check stops the call, not the import. If the module looks up its native object while it is being imported, the import itself throws on macOS. Keep that lookup lazy, so it runs the first time you call the module rather than at import time.

## Check for Liquid Glass

`nitro-ui-glass` links automatically on macOS. Its views use `NSGlassEffectView` and `NSGlassEffectContainerView`. Check `isLiquidGlassSupported` before relying on the glass look:

```tsx
import { isLiquidGlassSupported, LiquidGlassView } from 'nitro-ui-glass'
import { Text, View } from 'nitro-ui-renderer'

export function Panel() {
  if (!isLiquidGlassSupported) {
    return (
      <View style={{ background: '#ffffffcc', cornerRadius: 12 }} layout={{ padding: 12 }}>
        <Text>Plain surface</Text>
      </View>
    )
  }

  return (
    <LiquidGlassView effect="regular" style={{ cornerRadius: 12 }} layout={{ padding: 12 }}>
      <Text>Liquid Glass surface</Text>
    </LiquidGlassView>
  )
}
```

| macOS | `isLiquidGlassSupported` | What renders |
| --- | --- | --- |
| 13 to 15 | `false` | `LiquidGlassView` and `LiquidGlassContainerView` render as plain views. |
| 26 | `true`, unless `UIDesignRequiresCompatibility` is `true` in `Info.plist` | Glass. The `interactive` prop has no effect. |
| 27 and newer | `true`. macOS 27 ignores `UIDesignRequiresCompatibility`. | Glass, and `interactive` turns on `effectIsInteractive`. |

Every build stamps the macOS SDK version onto the app executable. macOS 26 and newer use that version to decide whether to draw the glass appearance. See [Building and distributing](building-and-distributing.md#what-a-build-does).

## Open links with `Linking.openURL`

On macOS, `Linking.openURL` from `nitro-links` hands the URL to the app registered for its scheme, the same as on iOS: `https:` opens the default browser, `mailto:` the mail app, and custom schemes the app that claims them. Its promise rejects for two kinds of input, before anything is opened:

- `file:` URLs. Open files with [`DesktopShell.openPath`](desktop-apis/shell.md) from `nitro-ui-desktop`.
- Strings without a scheme, such as `example.com` or `/tmp/notes.txt`.

It also rejects with `No app could open <url>: <reason>` when no app opens the URL. A string Foundation can't parse as a URL at all, such as an empty string or `http://[`, throws `<url> is not a valid URL.` when you call it, instead of rejecting.

```tsx
import { Linking } from 'nitro-links'

const allowed = new Set(['https:', 'mailto:'])

export async function openLink(href: string) {
  const url = new URL(href)
  if (!allowed.has(url.protocol)) return
  await Linking.openURL(url.toString())
}
```

macOS apps built with `nitro-ui-macos` are not sandboxed, so schemes like `ssh:`, `smb:`, or `vnc:` start their handler apps with your user's full privileges. Validate links that come from users, the network, or other untrusted sources before passing them to `Linking.openURL`, as above.

## Widgets

The same `*.widget.tsx` files make widgets on iOS and macOS, and `Widgets` calls are safe in shared code on every platform. See [Widgets](widgets.md).
