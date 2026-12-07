# Getting started

`nitro-ui-macos` adds a native AppKit macOS target to a NitroUI app without modifying upstream packages or touching your `ios/` and `android/` builds.

## Requirements

- macOS with Xcode 27 or newer (Swift 6.4+)
- [Bun](https://bun.com/docs/installation) on `PATH` (your app may be installed with `bun`, `npm`, or `pnpm`; the CLI itself runs with `bun`)
- Exact NitroUI and `nitro-core` versions matching the installed `nitro-ui-macos` release (check `dependencies` in `node_modules/nitro-ui-macos/package.json`; `prepare` checks every required package and exits with an error on mismatch)
- Deployment target: macOS 13.0 or newer (configurable via `minimumMacOS` in `macos/config.json`)

## Create a new app

```sh
bunx nitro-ui-macos create MyApp
cd MyApp
bun run macos:start
```

In a second terminal:

```sh
bun run macos
```

`create` scaffolds a NitroUI app with `create-nitro-ui`, adds `nitro-ui-macos` to `dependencies`, runs `init`, runs `bun install`, and runs `prepare`. Pass `--no-install` to skip `bun install` and `prepare`, or `--package <spec>` to install a specific `nitro-ui-macos` version or tarball path.

App names passed to `create` must start with a letter and contain only ASCII letters and digits.

The first native build compiles Hermes and takes several minutes. Later builds are incremental.

## Add macOS to an existing NitroUI app

From your app root:

```sh
bun add nitro-ui-macos
bunx nitro-ui-macos init
bun run macos:start
```

In a second terminal:

```sh
bun run macos
```

With `npm` or `pnpm`, install `nitro-ui-macos` using your package manager and run `npx nitro-ui-macos init` or `pnpm exec nitro-ui-macos init`.

To add desktop APIs (multiple windows, menus, tray icon, dialogs, clipboard, notifications, global shortcuts, drag and drop, and native AppKit controls), also install the `nitro-ui-desktop` release with the same version as `nitro-ui-macos` (`prepare` stops with an error on a mismatched pair) and run `prepare`:

```sh
bun add nitro-ui-desktop@<nitro-ui-macos version>
bun run macos:prepare
```

## What `init` creates

`nitro-ui-macos init` never overwrites existing files or existing `package.json` scripts. It creates:

- `macos/config.json` — app name, SwiftPM product name, bundle ID, version, build number, minimum macOS version, and icon path
- `macos/Package.swift` — SwiftPM executable manifest linking `../.nitro/macos/NitroUIApp`
- `macos/Sources/<Product>/main.swift` — AppKit `@main` entrypoint and `NitroUIAppDelegate` subclass
- `macos/Info.plist` — bundle metadata template
- `macos/Entitlements.plist` — defaults to `com.apple.security.network.client`
- `macos/AppIcon.icns` — default app icon
- `.agents/skills/nitro-ui-macos/SKILL.md` — agent skill for working on the macOS target

It also updates:

- `.gitignore` — appends `.nitro/`, `macos/.build/`, `macos/.swiftpm/`, and `macos/build/` if missing
- `package.json` — adds `macos`, `macos:start`, `macos:prepare`, `macos:build`, and `macos:package` scripts if not already defined
- `AGENTS.md` — creates the file if missing, or appends a `## macOS` section once (safe to re-run)

`macos/` is owned by your app. `.nitro/macos/` is generated and disposable; do not edit files inside it.

## Run and debug

Start the dev server (`nitro-ui-bundler` with the macOS platform plugin preloaded via Bun `--preload`):

```sh
bun run macos:start
```

Build and launch the Debug `.app` bundle (`macos/build/debug/<Name>.app`):

```sh
bun run macos
```

Like `nitro-ui ios`, `run` (alias `nitro-ui-macos macos`) launches the app and returns to the prompt. A second `run` quits the running Debug or Release instance of the app before launching the new one.

### macOS and iOS dev servers

`macos:start` and upstream `nitro-ui start` both default to port `8081` and both advertise themselves over Bonjour, but each builds bundles for its own platforms. The Mac app connected to `nitro-ui start` gets the iOS bundle, so `Platform.OS` is `'ios'` and every desktop API throws; an iOS or Android app opened from the `macos:start` terminal (`i` or `a`) gets the macOS bundle. To work on both at once, run them on different ports:

```sh
bunx nitro-ui start                                     # iOS and Android, port 8081
bunx nitro-ui-macos start --port 8082                   # macOS
bunx nitro-ui-macos run --server http://localhost:8082
```

While it runs, `start` records its process and port in `.nitro/macos/dev-server.json`. `run` warns when the dev server it is about to use wasn't started by `nitro-ui-macos start` for this app.

Like `nitro-ui start`, the dev server listens on every network interface so apps on other devices can reach it, and it advertises itself over Bonjour. Its endpoints have no authentication: anyone on the same network can download your app's JavaScript bundle and make it open your app's source files in your editor. Run it on networks you trust.

### Logs

- JavaScript `console` output goes to the macOS unified log (NitroUI's `Logger`, category `JavaScript`). The `macos:start` terminal prints it for the Debug app as `[JS] info ...` lines, the same way the NitroUI dev server prints iOS logs, along with the app binary's own native log messages as `[macOS] ...` lines. Messages from system frameworks and Nitro Modules' internal info messages are left out; Console.app shows them.
- The app's stdout and stderr (`print`, crash messages) go to `.nitro/macos/logs/debug.log` or `.nitro/macos/logs/release.log`. The `macos:start` terminal also prints the Debug file as it grows.
- Pass `--attach` to keep `run` attached instead: it streams the app's stdout, stderr, and unified log (including JS `console` output) until the app quits, and exits with the app's exit code. Ctrl+C, `SIGTERM`, and `SIGHUP` (a CI timeout, `timeout`, or a closed terminal) go to the app, and `run` waits for it to quit. Use it for Release builds, scripts, and self-tests.
- Console.app, or `log stream --predicate 'subsystem == "<bundleId>"'`, shows the full unified log.

```sh
bunx nitro-ui-macos run --release --attach
```

To use a custom port:

```sh
bunx nitro-ui-macos start --port 8082
bunx nitro-ui-macos run --server http://localhost:8082
```

You can also set `NITRO_DEV_SERVER_URL=http://localhost:8082` in the environment. To launch the already-bundled Debug JS without a running dev server, pass `--no-dev-server`. To relaunch the last build without rebuilding, pass `--skip-build` (or `--launch-only`). To build without launching, like `nitro-ui ios --build-only`, pass `--build-only`.

`build` and `run` print one progress line while the Swift package compiles, then the summary lines of their own steps. Compiler warnings are shown only for your app's own Swift and C sources, not for packages or generated code; when the build fails, every error is shown. The full compiler output is saved to `.nitro/macos/logs/build-debug.log` or `build-release.log`. Asset catalog, signing, and binary-editing tools stay quiet unless they warn or fail; when a tool fails, its full output is printed. Pass `--verbose` to print every tool command and all of its output.

Forward extra launch arguments to the app binary after `--`:

```sh
bunx nitro-ui-macos run -- --my-flag
```

### Debug tools

Compiled into Debug builds only and omitted from Release builds:

- `Cmd+R` — full JS runtime reload
- `Cmd+D` (or `m` in the dev server terminal) — toggle the native Dev Menu panel
- `Shift+Cmd+D` — open Change Dev Server
- Error overlay with symbolicated stack frames, code frame, and Open in Editor
- Dev Server launcher window with Bonjour discovery, saved Debug bundle cache, and retry
- `-NitroUIDevServerURL <url>` launch argument (passed automatically by `run`)

## Build

Debug build:

```sh
bun run macos:build
```

Release build (Static Hermes framework object + `main.hbc` bytecode, no dev code):

```sh
bunx nitro-ui-macos build --release
```

See [Building and distributing](building-and-distributing.md) for icons, signing, `.dmg` creation, and notarization.

## Configuration (`macos/config.json`)

`macos/config.json` accepts JSON or JSONC. Every command checks it and lists each problem with the field it is in; unknown fields are errors, so a misspelled field is caught instead of ignored:

```json
{
  "name": "MyApp",
  "product": "MyApp",
  "bundleId": "com.example.myapp",
  "version": "1.0.0",
  "buildNumber": "1",
  "minimumMacOS": "13.0",
  "icon": "macos/AppIcon.icns"
}
```

| Field | Required | Default | Notes |
| --- | --- | --- | --- |
| `name` | Yes | — | Display name and `.app` bundle name. Cannot be empty, start with `.`, contain `/`, or include control characters. |
| `bundleId` | Yes | — | Reverse-DNS identifier (e.g. `com.example.myapp`). |
| `product` | No | Derived from `name` | SwiftPM executable product and target name (`[A-Za-z][A-Za-z0-9_]*`). |
| `version` | No | `"1.0.0"` | Written to `CFBundleShortVersionString`. |
| `buildNumber` | No | `"1"` | Written to `CFBundleVersion`. |
| `minimumMacOS` | No | `"13.0"` | Must be `13.0` or newer and must match `.macOS(...)` in `macos/Package.swift`. |
| `icon` | No | `macos/AppIcon.icns` if present | Path relative to app root: `.icns`, `.iconset` directory, or `.png`. Must exist when set. |
| `entry` | No | `app.json` `entry`, then `src/index.tsx` | JS/TS entry file relative to app root. |
| `infoPlist` | No | `macos/Info.plist` if present | Custom `Info.plist` template relative to app root. Must exist when set. |
| `entitlements` | No | `macos/Entitlements.plist` if present | Custom entitlements plist relative to app root. Must exist when set. |
| `nativeModules` | No | `{ "include": [], "exclude": [] }` | Override native module autolinking by package name. |

`prepare` also reads `app.json` when present (`name`, `entry`, `layoutEngine` defaulting to `nitro-ui-layout-starlight`, `reactCompiler` defaulting to `true`, `modules` defaulting to `["Modules/*"]`, and `ios.project` / `ios.scheme` forwarded to `nitro-ui-bundler`).

## CLI reference

Global options:

- `--root <directory>` — run against a specific app directory instead of the current directory (every command but `create`; symlinks are resolved)
- `--verbose` — print every tool command `build`, `run`, and `package` run, and all of its output
- `--version`, `-v` — print the `nitro-ui-macos` version
- `--help`, `-h` — print usage help

Each command accepts only its own options below; any other option is an error rather than being ignored.

| Command | Options | What it does |
| --- | --- | --- |
| `create <AppName>` | `[--no-install] [--package <spec>]` | Scaffolds a new NitroUI app with `create-nitro-ui`, adds `nitro-ui-macos`, runs `init`, and optionally installs and prepares. |
| `init` | `[--name <Name>] [--bundle-id <id>]` | Creates `macos/`, `.agents/skills/nitro-ui-macos/SKILL.md`, and updates `.gitignore`, `package.json`, and `AGENTS.md` without overwriting existing files or scripts. |
| `prepare` | `[--clean]` | Checks NitroUI and `nitro-core` versions and `minimumMacOS`, autolinks macOS Nitro modules, runs Nitrogen for local modules when needed, stages `.nitro/macos/native/`, and generates `.nitro/macos/NitroUIApp/`. `--clean` forces codegen and removes `.nitro/macos/build/`. |
| `start` | `[--port <port>]` | Verifies the port is free (default `8081`, or port from `NITRO_DEV_SERVER_URL`), starts `nitro-ui-bundler` with the macOS platform plugin preloaded, and prints the Debug app's JS logs, native log messages, stdout, and stderr. |
| `build` | `[--release] [--arch arm64\|x86_64] [--jobs <n>\|-j <n>] [--scratch-path <dir>] [--clean]` | Verifies the Swift toolchain, runs `prepare`, bundles JS and assets, compiles Static Hermes framework code in Release, builds with `swift build`, stamps the SDK version with `vtool`, strips the Release `.app` binary, compiles asset catalogs with `actool`, copies the icon, syncs `Info.plist`, and signs the `.app`. `--clean` forces codegen and deletes the SwiftPM build directory first: `.nitro/macos/build/`, or the `--scratch-path` directory when it is one. |
| `run` (alias `macos`) | `[--release] [--attach] [--build-only] [--skip-build\|--launch-only] [--arch arm64\|x86_64] [--jobs <n>\|-j <n>] [--scratch-path <dir>] [--server <url>] [--no-dev-server] [-- <args...>]` | Checks that the dev server is reachable in Debug (unless `--no-dev-server`), builds (unless `--skip-build`), quits a running instance of the app, launches `macos/build/<config>/<Name>.app`, and returns. `--attach` streams the app's output and JS logs until it quits and exits with its exit code. `--build-only` builds without launching. |
| `package` | `[--arch arm64\|x86_64] [--jobs <n>\|-j <n>] [--scratch-path <dir>] [--sign <identity>] [--notarize <keychain-profile>] [--output <path.dmg>] [--no-dmg]` | Builds a Release `.app` and packages a `.dmg` via `hdiutil`. See [Building and distributing](building-and-distributing.md). |

## How staging works

1. `nitro-ui-macos prepare` symlinks shared C++, Nitrogen-generated bridges, and cross-platform Swift sources from installed upstream packages into `.nitro/macos/native/`, then overlays the AppKit implementations from `nitro-ui-macos/native/`. Files in `node_modules` are never modified.
2. `start` and `build` load the installed `nitro-ui-bundler` with Bun's `--preload nitro-ui-macos/preload`, which replaces `inlinePlatform.ts` so `Platform.OS` and `Platform.select` resolve for `'macos'`. Your iOS and Android builds continue using unmodified `nitro-ui-bundler`.
3. `swift build` compiles `macos/` against the generated `.nitro/macos/NitroUIApp` library and autolinked modules, then assembles `macos/build/<config>/<Name>.app`.
