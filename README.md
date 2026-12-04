> [!IMPORTANT]
> This is an unofficial community project. It is not made by or affiliated with Margelo or the NitroUI team. If the NitroUI team wants these package names, I will transfer them.

# NitroUI Desktop

Run [NitroUI](https://github.com/margelo/nitro-ui) apps on macOS with native AppKit views. Your iOS and Android builds stay unchanged.

[![NitroUI Desktop Lab, the demo app](docs/desktop-lab.jpg)](https://github.com/imranbarbhuiya/nitro-ui-desktop/releases/download/v0.0.2/desktop-lab.mp4)

*Click to watch the demo: a 100,000-row list, Liquid Glass, a resizable native sidebar, and native controls.*

## Packages

| Package | What it is |
| --- | --- |
| [`nitro-ui-macos`](packages/nitro-ui-macos) | The macOS renderer, dev tools and CLI |
| [`nitro-ui-desktop`](packages/nitro-ui-desktop) | Desktop APIs: windows, menus, tray, dialogs, shortcuts, drag and drop, and native controls |

Windows is planned after macOS. There is no Windows code yet.

## Start

You need macOS with Xcode 27 and [Bun](https://bun.com/docs/installation).

```sh
bunx nitro-ui-macos create MyApp
cd MyApp
bun run macos:start   # terminal 1: dev server
bun run macos         # terminal 2: build and launch
```

Add it to an existing NitroUI 0.3.0 app:

```sh
bun add nitro-ui-macos
bunx nitro-ui-macos init
```

The first build compiles Hermes and takes several minutes. Later builds are incremental.

## Status

This is an early release that supports exactly NitroUI 0.3.0. [PARITY.md](packages/nitro-ui-macos/PARITY.md) lists every NitroUI API and how it behaves on macOS. The [package README](packages/nitro-ui-macos#what-does-not-work--limitations) lists what doesn't work.

Found a bug? [Open an issue](https://github.com/imranbarbhuiya/nitro-ui-desktop/issues/new/choose). To contribute, read [CONTRIBUTING.md](CONTRIBUTING.md).

## License

MIT. NitroUI is made by Margelo, and parts of the macOS renderer are ported from its iOS renderer. See [LICENSE](LICENSE).
