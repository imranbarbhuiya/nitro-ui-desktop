# Cross-Platform Example

Upstream `create-nitro-ui` app initialized with `nitro-ui-macos init`, sharing one `src/` codebase across iOS and macOS (`com.example.crossplatformexample`).

## What it shows

- **Shared screens** (`src/screens.tsx`, `src/App.tsx`): Overview, Checklist, and Platform screens rendered from the same React tree with shared state and light/dark theme support.
- **Adaptive navigation** (`src/AdaptiveShell.tsx`): native AppKit `createSplitNavigator` with `SourceList` sidebar on macOS, native `createBottomTabNavigator` on iOS and Android.
- **Platform branching**: `Platform.OS` and `Platform.select` imported from `nitro-ui-macos` (compile-time replacement on macOS, runtime delegation to `nitro-ui-core` on mobile).
- **Guarded desktop APIs** (`src/desktop.tsx`, `src/ActionButton.tsx`): `DesktopMenu.setApplicationMenu` (`Cmd+1`..`Cmd+3`, `Cmd+N`, `Cmd+Shift+N`), `createDesktopWindow` companion window, `DesktopApp.setDockBadge`, and native AppKit `Button`, all guarded behind `isDesktopSupported()` and `isMacOS()`.
- **Liquid Glass fallback**: uses `LiquidGlassView` when `isLiquidGlassSupported` is `true` and plain card/button surfaces otherwise.

## Commands

Run from `apps/cross-platform-example` (after `bun install` at the repository root):

### macOS

- `bun run macos:start` — start the macOS dev server.
- `bun run macos` — build and launch the Debug `.app` against the dev server (pass `-- --no-dev-server` or run `nitro-ui-macos run --no-dev-server` to use the bundled Debug JS).
- `bun run macos:release` — build and launch the Release `.app` with Static Hermes.
- `bun run macos:prepare` — stage `.nitro/macos/`.
- `bun run macos:build` — build Debug `.app` (`macos/build/debug/CrossPlatformExample.app`).
- `bun run macos:build:release` — build Release `.app` (`macos/build/release/CrossPlatformExample.app`).
- `bun run macos:package` — build Release `.app` and `.dmg`.
- `bun run self-test` / `bun run self-test:release` — run the env-gated (`NITRO_MACOS_SELF_TEST=1`) in-process smoke check (set `NITRO_MACOS_CAPTURE_DIR=/path/to/dir` to write `macos-debug.png` or `macos-release.png`).

### iOS

- `bun run start` — start the upstream NitroUI dev server for mobile.
- `bun run ios --device <UDID>` — build, install, and launch Debug on an iOS simulator.
- `bun run ios:release --device <UDID>` — build, install, and launch Release on an iOS simulator.
- `bun run ios:build` — build Debug for iOS Simulator without installing.
- `bun run ios:build:release` — build Release for iOS Simulator without installing.

### Other

- `bun run typecheck` — run TypeScript type checking.
