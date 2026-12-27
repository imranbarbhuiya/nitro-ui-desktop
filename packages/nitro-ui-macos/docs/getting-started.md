# Getting started

Create a NitroUI app with a native macOS target, or add macOS to an app you already have, and run it on your Mac.

`nitro-ui-macos` adds a `macos/` project to a [NitroUI](https://nitro-ui.com) app. Your React components render as AppKit views, and your `ios/` and `android/` projects stay unchanged. Upstream packages in `node_modules` are never modified.

For Windows, follow the [Windows setup guide](https://github.com/imranbarbhuiya/nitro-ui-desktop/blob/main/packages/nitro-ui-windows/README.md#start). You can add both targets to the same app.

## Requirements

| Tool | Version |
| --- | --- |
| macOS with Xcode | Xcode 27 or newer, which includes Swift 6.4 |
| [Bun](https://bun.com/docs/installation) | 1.4.4 or newer, on your `PATH`. The CLI itself runs with `bun`, even when your app uses `npm` or `pnpm`. |
| NitroUI | The exact version `nitro-ui-macos` supports. This release supports NitroUI 0.8.0. New to NitroUI? Start with [its docs](https://nitro-ui.com/docs). |
| Deployment target | macOS 13.0 or newer. Set it with [`minimumMacOS`](configuration.md#minimummacos). |

Check what you have before you start:

```sh
xcode-select -p        # /Applications/Xcode.app/Contents/Developer
xcodebuild -version    # Xcode 27.0 or newer
swift --version        # Apple Swift version 6.4 or newer
bun --version          # 1.4.4 or newer
```

> [!IMPORTANT]
> Install Xcode itself and select it. `xcode-select -p` prints the developer directory in use: if it prints `/Library/Developer/CommandLineTools`, the Command Line Tools are selected instead of Xcode. Select Xcode with `sudo xcode-select -s /Applications/Xcode.app/Contents/Developer`. `build` checks the macOS SDK and the Swift version, and stops with the errors listed under [Swift or Xcode not found](troubleshooting.md#swift-or-xcode-not-found).

`prepare`, `start`, and `build` check the installed NitroUI packages and `nitro-core` against the versions in `node_modules/nitro-ui-macos/package.json` and stop with an error when they differ. See [Troubleshooting](troubleshooting.md#unsupported-package-version-or-cannot-find-required-package).

## Create a new app

Run this from the directory where you keep your projects. `create` scaffolds a NitroUI app, adds the macOS target, installs dependencies, and stages the native project.

```sh
bunx nitro-ui-macos create MyApp
cd MyApp
```

Start the dev server:

```sh
bun run macos:start
```

Press `d` in that terminal to build and launch the app.

> [!NOTE]
> The first build compiles Hermes and takes several minutes. Later builds are incremental.

### What you should see

`create` ends with `Created MyApp with macOS support.` and the commands to run next. When the build finishes, the Debug app launches and opens a window, 960×640 points by default, on the template's Home screen: the NitroUI logo, the word NitroUI, and the line `Edit src/App.tsx to get started.`

To see a change, open `src/App.tsx`, edit that line, and save. The Debug app loads its JavaScript from the dev server and reloads when you save, so the window updates without another build. `console.log` output shows up in the `macos:start` terminal as `[JS] info ...` lines.

If the build stops or no window opens, see [Troubleshooting](troubleshooting.md).

### Naming the app

The app name must start with a letter and contain only ASCII letters and digits. `create` uses the last path segment as the name, so `bunx nitro-ui-macos create apps/Notes` creates `apps/Notes` with the name `Notes`.

`create` runs these steps:

1. `bun x create-nitro-ui@0.8.0 <dir> --no-install` to scaffold the NitroUI app.
2. Adds `nitro-ui-macos` to `dependencies` in the new `package.json`.
3. Runs [`init`](#what-init-creates).
4. Runs `bun install` and [`prepare`](cli.md#prepare), unless you pass `--no-install`.

See [`create`](cli.md#create) for its flags.

## Add macOS to an existing NitroUI app

From your app root, install the package and run `init`:

```sh
bun add nitro-ui-macos
bunx nitro-ui-macos init
```

With npm or pnpm, install with your package manager and run `npx nitro-ui-macos init` or `pnpm exec nitro-ui-macos init`.

Then start the dev server and press `d` to build and launch the app:

```sh
bun run macos:start
```

`init` takes the app name from `name` in `app.json`, then `name` in `package.json`, then the directory name. It derives the bundle ID from the name as `com.example.<name>`. Pass `--name` and `--bundle-id` to choose them yourself:

```sh
bunx nitro-ui-macos init --name "Field Notes" --bundle-id com.example.fieldnotes
```

## Add desktop APIs

Install `nitro-ui-desktop` for windows, menus, a menu bar icon, dialogs, clipboard, notifications, global shortcuts, drag and drop, and native AppKit controls. Use the release with the same version as `nitro-ui-macos`, then run `prepare` so the macOS project links it:

```sh
bun add nitro-ui-desktop@<nitro-ui-macos version>
bun run macos:prepare
```

`nitro-ui-macos`, `nitro-ui-windows` and `nitro-ui-desktop` ship at the same version. Each target's `prepare` checks its version against `nitro-ui-desktop`. If your app also targets Windows, run `bunx nitro-ui-windows prepare` on Windows.

Both targets support the [desktop APIs](desktop-apis/index.md). The [AppKit controls](controls/index.md) require macOS.

## What `init` creates

`init` never overwrites a file or a `package.json` script that already exists. Running it again is safe.

| Path | What it is |
| --- | --- |
| `macos/config.json` | App name, SwiftPM product, bundle ID, version, build number, minimum macOS version, and icon. See [Configuration](configuration.md). |
| `macos/Package.swift` | SwiftPM manifest for the app executable. It depends on the generated `../.nitro/macos/NitroUIApp` package. |
| `macos/Sources/<Product>/main.swift` | The AppKit entry point and an `AppDelegate` subclass of `NitroUIAppDelegate` that sets the window title and a 960×640 default size. |
| `macos/Info.plist` | The bundle metadata template. `build` fills in the keys that come from `config.json`. |
| `macos/Entitlements.plist` | Grants `com.apple.security.network.client`. |
| `macos/AppIcon.icns` | A default app icon. `config.json` names it in `icon`, so to drop it, remove the `icon` field too; a missing file fails the build. |
| `.agents/skills/nitro-ui-macos/SKILL.md` | A skill that points coding agents at these guides. |

It also updates three files:

- `.gitignore` gets `.nitro/`, `macos/.build/`, `macos/.swiftpm/`, and `macos/build/` if they are missing.
- `package.json` gets these scripts if they are not defined yet:

  | Script | Runs |
  | --- | --- |
  | `macos` | `nitro-ui-macos run` |
  | `macos:start` | `nitro-ui-macos start` |
  | `macos:prepare` | `nitro-ui-macos prepare` |
  | `macos:build` | `nitro-ui-macos build` |
  | `macos:package` | `nitro-ui-macos package` |

- `AGENTS.md` is created, or gets a `## macOS` section appended once.

`macos/` belongs to your app: commit it and edit it. `.nitro/macos/` is generated and disposable. Don't edit files inside it; `prepare` rewrites them.

## Run and debug

`bun run macos:start` starts the NitroUI dev server with the macOS platform transform. Its terminal takes the dev server's keys (`r` reloads, `m` toggles the dev menu, `?` lists them all) and two more:

| Key | What it does |
| --- | --- |
| `d` | Builds the Debug app at `macos/build/debug/<Name>.app` and launches it connected to this dev server. A running copy of the app quits first. |
| `shift+d` | Launches the last Debug build without building. |

`bun run macos` does the same as `d` from another terminal, a script, or an agent: it builds, launches, and returns to the prompt. It connects to `NITRO_DEV_SERVER_URL`, or port `8081`, unless you pass `--server`, while `d` always uses the dev server it was pressed in. `bun run macos --skip-build` is `shift+d`.

The Debug app loads JavaScript from the dev server and reloads when you save. To use another port:

```sh
bunx nitro-ui-macos start --port 8082
bunx nitro-ui-macos run --server http://localhost:8082
```

You can also set `NITRO_DEV_SERVER_URL=http://localhost:8082` for both commands. See [`run`](cli.md#run) for every flag, including `--no-dev-server`, `--skip-build`, `--build-only`, and `--attach`.

### macOS and iOS dev servers

`macos:start` and upstream `nitro-ui start` both default to port `8081` and both advertise themselves over Bonjour, but each builds bundles for its own platforms. An app connected to the other server gets that server's bundle:

| App | Dev server | Bundle it gets |
| --- | --- | --- |
| Mac app | `nitro-ui start` | iOS. `Platform.OS` is `'ios'` and every desktop API throws. |
| iOS app, opened from the `macos:start` terminal with `i` | `macos:start` | macOS. |
| Android app | `macos:start` | Android, as usual. |

To work on both at once, run them on different ports:

```sh
bunx nitro-ui start                                     # iOS and Android, port 8081
bunx nitro-ui-macos start --port 8082                   # macOS
bunx nitro-ui-macos run --server http://localhost:8082
```

While it runs, `start` records its process and port in `.nitro/macos/dev-server.json`. `run` warns when the dev server it is about to use wasn't started by `nitro-ui-macos start` for this app.

> [!WARNING]
> Like `nitro-ui start`, the dev server listens on every network interface so apps on other devices can reach it. Its endpoints have no authentication: anyone on the same network can download your app's JavaScript bundle and make it open your app's source files in your editor. Run it on networks you trust.

### Logs

- JavaScript `console` output goes to the macOS unified log. The `macos:start` terminal prints it for the Debug app as `[JS] info ...` lines, along with the app's own native log messages as `[macOS] ...` lines. Messages from system frameworks are left out; Console.app shows them.
- The app's stdout and stderr go to `.nitro/macos/logs/debug.log` or `.nitro/macos/logs/release.log`. The `macos:start` terminal also prints the Debug file as it grows.
- `run --attach` keeps `run` attached instead. It streams stdout, stderr, and the unified log (including JS `console` output) until the app quits, and exits with the app's exit code. Ctrl+C, `SIGTERM`, and `SIGHUP` (a CI timeout, `timeout`, or a closed terminal) go to the app, and `run` waits for it to quit. Use it for Release builds, scripts, and self-tests.

```sh
bunx nitro-ui-macos run --release --attach
```

JavaScript `console` output is logged at the info and debug levels, which `log stream` and Console.app hide by default. To see the full unified log, open Console.app with Action > Include Info Messages turned on, or run:

```sh
log stream --level debug --predicate 'subsystem == "com.example.myapp"'
```

### Tests

`bunx nitro-ui-macos test` runs `*.harness.ts(x)` files written with `nitro-ui-harness` inside the Debug app, in the background. See [`test`](cli.md#test).

### Debug tools

Debug builds include NitroUI's dev tools. Release builds leave them out completely.

| Shortcut | Action |
| --- | --- |
| `Cmd+R` | Reload the JavaScript runtime |
| `Cmd+D`, or `m` in the dev server terminal | Show or hide the Dev Menu |
| `Shift+Cmd+D` | Change the dev server URL |

Errors show in an overlay with symbolicated stack frames, a code frame, and Open in Editor. When the app can't reach a dev server, it opens a launcher window that finds servers on your network with Bonjour and can run the last bundle it saved.

`run` passes `-NitroUIDevServerURL <url>` to the app. Pass the same argument when you launch the Debug binary yourself.

A reload tears down what the previous JavaScript run created with `nitro-ui-desktop`: extra windows close, menu bar icons go away, global shortcuts unregister, and the app menu returns to its default. Set them up again from code that runs at startup.

## Build

Build the Debug app without launching it:

```sh
bun run macos:build
```

Build a Release app. Release builds compile your JavaScript to Hermes bytecode and leave out the dev tools.

```sh
bunx nitro-ui-macos build --release
```

The app is written to `macos/build/release/<Name>.app`. To sign it, package a `.dmg`, and notarize, see [Building and distributing](building-and-distributing.md).

## How the macOS target fits together

Three steps turn your app into a Mac app. Each one reads what the step before it wrote:

```text
node_modules/nitro-ui-*  --  prepare  ------>  .nitro/macos/native/ and .nitro/macos/NitroUIApp
src/                     --  start, build  ->  a JavaScript bundle for 'macos'
macos/ + NitroUIApp      --  swift build  -->  macos/build/<config>/<Name>.app
```

| Step | Command | What happens |
| --- | --- | --- |
| 1. Stage the native sources | `prepare` | Links shared C++, Nitrogen-generated bridges, and cross-platform Swift sources from your installed NitroUI packages into `.nitro/macos/native/`, then adds the AppKit implementations that ship in `nitro-ui-macos`. It also autolinks [native modules](native-modules.md) and generates the `.nitro/macos/NitroUIApp` Swift package. |
| 2. Bundle the JavaScript | `start`, `build` | Run the installed `nitro-ui-bundler` with a preload that makes `Platform.OS` and `Platform.select` resolve for `'macos'`. Your iOS and Android builds keep using the bundler unchanged. See [macOS-only code](macos-only-code.md). |
| 3. Compile and assemble | `build` | `swift build` compiles `macos/` against the generated package. `build` then assembles `macos/build/<config>/<Name>.app`. |

## Next steps

- Branch on the platform in shared code: [macOS-only code](macos-only-code.md)
- Open windows, set menus, and read files: [Desktop APIs](desktop-apis/index.md)
- Use AppKit buttons, sliders, sidebars, and toolbars: [Native controls](controls/index.md)
- Every command and flag: [CLI reference](cli.md)
- Ship a signed `.dmg`: [Building and distributing](building-and-distributing.md)
- Drive the app from a coding agent or an end-to-end test: [Agent-driven testing](agent-driven-testing.md)
