# macOS-only code

Use `Platform` or the guards in `nitro-ui-desktop` to run code only on macOS while keeping shared code working on iOS and Android.

## Platform file extensions

`nitro-ui-macos` does **not** resolve `.macos.ts` or `.macos.tsx` (or `.ios.ts` / `.android.ts`) extensions. Upstream `nitro-ui-bundler` uses standard module resolution without platform-specific filenames. Put shared and platform-specific branches in regular `.ts` / `.tsx` files using `Platform.OS`, `Platform.select`, or `isMacOS()`.

## `Platform.OS` and `Platform.select`

Import `Platform` from `nitro-ui-macos` in cross-platform code so TypeScript includes `'macos'` in the `PlatformOS` union (`'ios' | 'android' | 'macos'`):

```ts
import { Platform } from 'nitro-ui-macos'

const padding = Platform.select({
  ios: 16,
  android: 16,
  macos: 24,
})

if (Platform.OS === 'macos') {
  // Runs only on macOS
}
```

How `Platform` behaves per target:

- **macOS (`nitro-ui-macos start` / `build`)**: The preloaded `inlinePlatform` Rolldown plugin rewrites `Platform.OS` to `'macos'` and replaces static `Platform.select({ ... })` calls with the `macos` branch, falling back to `ios` when no `macos` key is provided. Unselected branches are eliminated. It also replaces the runtime `nitro-ui-core` `Platform` module so dynamic references (like `const p = Platform; p.OS` or `Platform.select(variable)`) still return `'macos'` and prefer `macos` over `ios`. This applies to `Platform` imported from either `nitro-ui-macos` or `nitro-ui-core`.
- **iOS and Android (unmodified `nitro-ui-bundler`)**: `Platform` from `nitro-ui-macos` delegates directly to `nitro-ui-core` and returns `'ios'` or `'android'`.

Note that the native `core.Platform.OS` HybridObject stays `.ios` on macOS so unmodified upstream `nitro-ui-bundler` dev server protocol keeps working; always read `Platform.OS` in JS/TS.

### `Platform.select` compile-time rules

The `inlinePlatform` transform rejects two patterns at bundle time:

1. Using `Platform.OS` inside `Platform.select(...)` — write each platform's value directly instead.
2. Nesting a `Platform.select(...)` call inside another `Platform.select(...)` — flatten it into one `Platform.select` call.

Static replacement only runs when `Platform.select` receives a single plain object literal without computed keys, getters/setters, or methods. Dynamic object arguments fall through to the runtime `Platform.select` implementation.

## Guarding `nitro-ui-desktop` calls

Importing `nitro-ui-desktop` in shared iOS, Android, and macOS code is safe: module initialization does not look up desktop HybridObjects. Guard calls and rendered desktop controls with `isDesktopSupported()` or `isMacOS()`:

```tsx
import { Button, DesktopApp, isDesktopSupported, isMacOS } from 'nitro-ui-desktop'
import { Text, View } from 'nitro-ui-renderer'

export function Header() {
  if (isMacOS()) {
    DesktopApp.setDockBadge('3')
  }

  return (
    <View layout={{ flexDirection: 'row', gap: 8 }}>
      <Text>Inbox</Text>
      {isDesktopSupported() ? (
        <Button title="Refresh" onPress={() => console.log('refresh')} />
      ) : null}
    </View>
  )
}
```

Calling a `nitro-ui-desktop` API on iOS or Android without a guard throws a descriptive error (`assertDesktopSupported` / `assertMacOSSupported`) without touching missing native modules:

- `isDesktopSupported()` — returns `true` when `Platform.OS === 'macos'`.
- `isMacOS()` — returns `true` when `Platform.OS === 'macos'`. Use this for macOS-specific features (Dock badge, Dock menu, Dock bounce, activation policy, SF Symbol tray icon).
- `assertDesktopSupported(feature)` — throws if `isDesktopSupported()` is `false`.
- `assertMacOSSupported(feature)` — throws if `isMacOS()` is `false`.

## Guarding iOS/Android-only native modules

When `nitro-ui-macos prepare` skips a native module (for example, one that imports `UIKit`), its native HybridObject is not registered in the macOS binary. A top-level static import of a module that eagerly looks up its HybridObject at evaluation time will throw on macOS.

Guard usage behind `Platform.OS` and keep the native module lookup lazy (or split it into a helper imported/called only on mobile):

```ts
import { Platform } from 'nitro-ui-macos'

export async function triggerHaptic() {
  if (Platform.OS === 'macos') return
  // Call iOS/Android-only module here
}
```

## Checking Liquid Glass availability

`nitro-ui-glass` links automatically on macOS with `nitro-ui-macos`'s AppKit overlay (`NSGlassEffectView` and `NSGlassEffectContainerView`). Check `isLiquidGlassSupported` before relying on glass visuals:

```tsx
import { isLiquidGlassSupported, LiquidGlassView } from 'nitro-ui-glass'
import { Text, View } from 'nitro-ui-renderer'

export function Panel() {
  if (!isLiquidGlassSupported) {
    return (
      <View style={{ background: '#ffffffcc', cornerRadius: 12 }} layout={{ padding: 12 }}>
        <Text>Fallback surface</Text>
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

`isLiquidGlassSupported` is `true` on macOS 26 and newer (unless `UIDesignRequiresCompatibility` is `true` in `Info.plist` on macOS 26; macOS 27 ignores that key). On macOS 13–15 it is `false` and `LiquidGlassView` / `LiquidGlassContainerView` render as plain views. The `interactive` prop applies `effectIsInteractive` on macOS 27 and newer.

## Opening links with `Linking.openURL`

On macOS, `Linking.openURL` from `nitro-ui-core` hands the URL to the app registered for its scheme, the same as on iOS: `https:` opens the default browser, `mailto:` the mail app, and custom schemes the app that claims them. Two kinds of input throw instead:

- `file:` URLs. Open files with `DesktopShell.openPath` from `nitro-ui-desktop`.
- Strings without a scheme, such as `example.com` or `/tmp/notes.txt`.

macOS apps built with `nitro-ui-macos` are not sandboxed, so schemes like `ssh:`, `smb:` or `vnc:` start their handler apps with full user privileges. Validate links that come from users, the network or other untrusted sources (for example, allow only `https:`) before passing them to `Linking.openURL`.
