# NitroUI Desktop

Run [NitroUI](https://github.com/margelo/nitro-ui) apps on macOS with AppKit and on Windows with WinUI 3, with desktop APIs and widgets on both. Your iOS and Android builds stay unchanged.

[![NitroUI Desktop Lab, the demo app](docs/desktop-lab.jpg)](https://github.com/imranbarbhuiya/nitro-ui-desktop/releases/download/v0.0.2/desktop-lab.mp4)

*Click to watch the demo: a 100,000-row list, Liquid Glass, a resizable native sidebar, and native controls.*

## Packages

| Package | What it is |
| --- | --- |
| [`nitro-ui-macos`](packages/nitro-ui-macos) | The macOS renderer, [widgets](packages/nitro-ui-macos/docs/widgets.md), dev tools, bundler plugin, and CLI |
| [`nitro-ui-desktop`](packages/nitro-ui-desktop) | Multiple windows, menus, tray icons, dialogs, clipboard, notifications, shell, shortcuts and drag and drop on both platforms. Native AppKit controls on macOS |
| [`nitro-ui-windows`](packages/nitro-ui-windows) | The Windows renderer, [widgets](packages/nitro-ui-macos/docs/widgets.md#on-windows), dev tools, bundler plugin and CLI for x64 and ARM64. See [desktop API coverage](packages/nitro-ui-desktop/PARITY.md) |

## Start

For Windows, follow the [Windows setup guide](packages/nitro-ui-windows/README.md#requirements). Try the [example app's Desktop tab](apps/windows-example#desktop-tab) to open a second window, drag a note or add a tray icon. In shared code, use `isDesktopSupported()` for desktop APIs and `isMacOS()` for AppKit controls.

The macOS target requires Xcode 27+ (Swift 6.4+) and [Bun](https://bun.com/docs/installation) 1.4.4+, which runs NitroUI's CLI and dev server. Your app's dependencies can still be installed with npm or pnpm.

```sh
bunx nitro-ui-macos create MyApp
cd MyApp
bun run macos:start   # dev server: press d to build and launch the app, or run `bun run macos` in a second terminal
```

Add it to an existing NitroUI 0.8.0 app:

```sh
bun add nitro-ui-macos
bunx nitro-ui-macos init
```

`create` and `init` also install an agent skill at `.agents/skills/nitro-ui-macos/SKILL.md` and add a `## macOS` section to `AGENTS.md`.

The first build compiles Hermes and takes several minutes. Later builds are incremental.

## Guides

All guides also ship inside `node_modules/nitro-ui-macos/docs/`.

- [Getting started](packages/nitro-ui-macos/docs/getting-started.md) — create or add the macOS target, run, debug, and build
- [CLI reference](packages/nitro-ui-macos/docs/cli.md) — every command and flag
- [Configuration](packages/nitro-ui-macos/docs/configuration.md) — `macos/config.json` reference
- [macOS-only code](packages/nitro-ui-macos/docs/macos-only-code.md) — `Platform`, conditional code, cross-platform import safety, Liquid Glass checks
- [Widgets](packages/nitro-ui-macos/docs/widgets.md) — widgets on the Mac desktop, in Notification Center and on the Windows Widgets Board, from the same files as on iOS
- [Desktop APIs](packages/nitro-ui-macos/docs/desktop-apis/index.md) — windows, menus, menu bar icon, dialogs, clipboard, notifications, shell, shortcuts, drag and drop
- [Native controls](packages/nitro-ui-macos/docs/controls/index.md) — AppKit controls as React components
- [Native modules on macOS](packages/nitro-ui-macos/docs/native-modules.md) — autolinking, overrides, tested libraries, writing macOS modules
- [Building and distributing](packages/nitro-ui-macos/docs/building-and-distributing.md) — Release builds, icons, signing, `.dmg`, notarization
- [Troubleshooting](packages/nitro-ui-macos/docs/troubleshooting.md) — error messages and fixes

## Supported versions

This release supports NitroUI 0.8.0. The feature matrices describe how each NitroUI spec member behaves on each platform.

- [macOS](packages/nitro-ui-macos/PARITY.md) runs on macOS 13.0 or later.
- [Windows](packages/nitro-ui-windows/PARITY.md) runs on Windows 10 version 2004 or later on x64, and Windows 11 on ARM64.

Found a bug? [Open an issue](https://github.com/imranbarbhuiya/nitro-ui-desktop/issues/new/choose). To contribute, read [CONTRIBUTING.md](CONTRIBUTING.md).

## About

NitroUI is made by [Margelo](https://margelo.com). NitroUI Desktop is maintained independently, and parts of its macOS renderer are ported from NitroUI's iOS renderer. If the NitroUI team wants the `nitro-ui-macos` or `nitro-ui-desktop` package names, they're theirs.

## License

MIT. See [LICENSE](LICENSE).
