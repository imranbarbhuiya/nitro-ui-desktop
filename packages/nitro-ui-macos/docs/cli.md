# CLI reference

Every `nitro-ui-macos` command and flag, with defaults and the files each command reads and writes.

Run the CLI with `bunx nitro-ui-macos <command>` or through the `macos*` scripts that [`init`](getting-started.md#what-init-creates) adds to `package.json`. The CLI requires Bun on your `PATH`, even when your app uses npm or pnpm.

```sh
nitro-ui-macos <command> [options]
```

## Global options

| Option | Default | What it does |
| --- | --- | --- |
| `--root <directory>` | Current directory | Run against this app directory. Every command but `create` takes it. Symlinks are resolved, so paths match the ones macOS reports for the running app. |
| `--verbose` | Off | Print every tool command that `build`, `run`, and `package` run, and all of its output; for `create`, the scaffolder and `bun install` (its `prepare` step stays quiet). |
| `--version`, `-v` | Off | Print the `nitro-ui-macos` version. |
| `--help`, `-h` | Off | Print usage. Running `nitro-ui-macos` with no command does the same. |

Each command accepts only its own options, listed below. Any other option is an error rather than being ignored:

```
build doesn't take --port. Run `nitro-ui-macos --help` for each command's options.
```

An option that no command takes stops with the message from Node's argument parser:

```
Unknown option '--prot'. To specify a positional argument starting with a '-', place it at the end of the command after '--', as in '-- "--prot"
```

Extra positional arguments are errors too, and only `run` takes app arguments after `--`. When a command fails, the CLI prints the error message and exits with status `1`.

## `create`

Create a new NitroUI app with the macOS target added.

```sh
nitro-ui-macos create <AppName> [--no-install] [--package <spec>]
```

| Option | Default | What it does |
| --- | --- | --- |
| `<AppName>` | Required | Directory to create. Its last path segment is the app name, which must start with a letter and contain only ASCII letters and digits. Any other name stops with `Cannot create an app named "<name>". Use a name containing only letters and numbers, starting with a letter.` |
| `--no-install` | Off | Skip `bun install` and `prepare`. Run `bun install` in the app yourself; the first build runs `prepare`. |
| `--package <spec>` | The running `nitro-ui-macos` version | Dependency spec written for `nitro-ui-macos` in the new `package.json`, such as a version, a git URL, or a path to a tarball or folder, with or without `file:`. A relative path is taken from where you run `create`. Start a folder's path with `./` or `../`: Bun reads `dist/folder` as a GitHub repository. |

`create` runs `bun x create-nitro-ui@0.8.0 <dir> --no-install`, adds `nitro-ui-macos` to `dependencies`, runs `init`, then runs `bun install` and `prepare`. The output of `create-nitro-ui` shows only if it fails, or with `--verbose`.

The directory must be new or empty. If the install or `prepare` fails, the app is already there: fix the problem and run the command the error ends with, not `create` again.

## `init`

Add a `macos/` project to an existing NitroUI app.

```sh
nitro-ui-macos init [--name <Name>] [--bundle-id <id>]
```

| Option | Default | What it does |
| --- | --- | --- |
| `--name <Name>` | `name` in `app.json`, then `name` in `package.json`, then the directory name | Display name of the app. Also used for the `.app` bundle name. |
| `--bundle-id <id>` | `com.example.<name>`, with the name lowercased and non-alphanumeric runs replaced by `-` | Reverse-DNS bundle identifier. |

`init` derives the SwiftPM product name from the display name by removing characters that aren't letters, digits, or `_`. When the name or bundle identifier isn't valid, `init` names where the name came from (`--name`, the `app.json` name, the `package.json` name, or the directory name), lists each problem, and suggests passing `--name` and `--bundle-id`. It never overwrites existing files or scripts. See [What `init` creates](getting-started.md#what-init-creates) for the full list.

## `prepare`

Check versions and stage the native project in `.nitro/macos/`.

```sh
nitro-ui-macos prepare [--clean]
```

| Option | Default | What it does |
| --- | --- | --- |
| `--clean` | Off | Run Nitrogen for every local native module even if its inputs haven't changed, and delete `.nitro/macos/build/`. |

`prepare`:

1. Reads `macos/config.json` and `app.json`, and checks that `minimumMacOS` matches the `.macOS(...)` platform in `macos/Package.swift`.
2. Checks that the installed NitroUI packages and `nitro-core` match the exact versions this release supports.
3. Finds native modules and decides which ones to link. See [Native modules](native-modules.md).
4. Runs Nitrogen for local modules whose sources changed.
5. Links upstream sources and the AppKit overlays into `.nitro/macos/native/` and writes the `.nitro/macos/NitroUIApp` Swift package.

`build` and `run` call `prepare` for you. Run it yourself after you add or remove a native module, change a `.nitro.ts` spec in a local module, or change `nativeModules` in `macos/config.json`.

## `start`

Start the NitroUI dev server with the macOS platform transform.

```sh
nitro-ui-macos start [--port <port>]
```

| Option | Default | What it does |
| --- | --- | --- |
| `--port <port>` | The port in `NITRO_DEV_SERVER_URL`, or `8081` | Port to listen on. Must be an integer from 1 to 65535. |

`start` checks that the port is free on `127.0.0.1` and `0.0.0.0`, checks package versions, and runs the installed `nitro-ui-bundler` dev server with the macOS preload. It reads the entry file from `entry` in `macos/config.json`, then `entry` in `app.json`, then `src/index.tsx`.

While it runs, and when the app has a `macos/config.json`, it prints the Debug app's JS `console` output, the app's own native log messages, and the stdout and stderr file that `run` writes. It also records its process and port in `.nitro/macos/dev-server.json`, which `run` reads to check that it is talking to this app's macOS dev server. Ctrl+C, `SIGTERM`, and `SIGHUP` go to the bundler.

In a terminal, the dev server reads single keys: `r` reloads the app, `m` toggles the dev menu, `?` lists them, `q` quits. When the app has a `macos/config.json`, `start` adds two:

| Key | What it does |
| --- | --- |
| `d` | Runs [`run`](#run) for this app against this dev server: builds the Debug app, quits a running copy, and launches the new build. |
| `shift+d` | The same with `--skip-build`: launches the last Debug build, or fails with `No build at ...` when there is none. |

The build prints in the same terminal, and the launched app's logs follow as for any other launch. Pressing either key while a build is running prints `A macOS build is already running.` and does nothing else. Quitting the dev server stops a build that is running, so nothing launches afterwards; compiler jobs it had already started finish what they were compiling. An app it already launched keeps running. The dev server's own `i` and `a` keys build iOS and Android apps, which would load this server's macOS bundle on iOS; see the next paragraph.

The dev server builds macOS bundles in place of iOS ones; Android requests still get Android bundles. Upstream `nitro-ui start` also defaults to port `8081`, so give one of them another port to run iOS and macOS at the same time. See [macOS and iOS dev servers](getting-started.md#macos-and-ios-dev-servers).

The dev server listens on every network interface and has no authentication. Run it on networks you trust.

## `build`

Bundle the JavaScript and build the `.app`.

```sh
nitro-ui-macos build [--release] [--arch arm64|x86_64] [--jobs <n>] [--scratch-path <dir>] [--clean]
```

| Option | Default | What it does |
| --- | --- | --- |
| `--release` | Off (Debug) | Build the Release configuration: Hermes bytecode, no dev tools, stripped executable. |
| `--arch <arch>` | The host architecture | `arm64` or `x86_64`. |
| `--jobs <n>`, `-j <n>` | SwiftPM's default | Maximum parallel jobs for `swift build`. Must be a positive integer. |
| `--scratch-path <dir>` | `.nitro/macos/build` | SwiftPM build directory, relative to the app root. Point several apps at one directory to share a cache. |
| `--clean` | Off | Run Nitrogen for every local module and delete `.nitro/macos/build/`. With `--scratch-path`, that directory is deleted too when it is a SwiftPM build directory; one that isn't is left alone and the build stops. |

The app is written to `macos/build/debug/<Name>.app` or `macos/build/release/<Name>.app`. Each build:

1. Checks for macOS, `xcrun`, the macOS SDK, and Swift 6.4 or newer.
2. Runs `prepare`.
3. Bundles the JavaScript and assets. Release builds compile it to `main.hbc`, write its source map to `.nitro/macos/bundle/release/main.hbc.map`, and generate a Static Hermes framework object.
4. Runs `swift build` for the app's product.
5. Copies the executable, stamps the SDK version with `xcrun vtool`, and strips it in Release.
6. Installs the app icon, writes `Info.plist`, and compiles asset catalogs.
7. Compiles, bundles and signs the widget extension when the app has [widgets](macos-only-code.md#widgets).
8. Signs the bundle ad hoc, with the entitlements file if there is one.

`--arch` takes only `arm64` or `x86_64`; anything else stops with `Unsupported architecture "<value>". Use "arm64" or "x86_64".` A `--jobs` value that isn't a positive integer stops with `Invalid --jobs value "<value>". Expected a positive integer.`

See [Building and distributing](building-and-distributing.md) for what each step writes.

## `run`

Build the app, launch it, and return. The alias `macos` does the same.

```sh
nitro-ui-macos run [--release] [--attach] [--build-only | --skip-build] [--server <url>] [--no-dev-server] [--arch arm64|x86_64] [--jobs <n>] [--scratch-path <dir>] [-- <app args...>]
```

| Option | Default | What it does |
| --- | --- | --- |
| `--release` | Off (Debug) | Build and launch the Release app. |
| `--attach` | Off | Stay attached: stream the app's stdout, stderr, and unified log until it quits, and exit with its exit code. Ctrl+C, `SIGTERM`, and `SIGHUP` (a CI timeout, `timeout`, or a closed terminal) go to the app, and `run` waits for it to quit. |
| `--build-only` | Off | Build without launching. |
| `--skip-build`, `--launch-only` | Off | Launch the last build without building. Fails if there is no build yet. |
| `--server <url>` | `NITRO_DEV_SERVER_URL`, or `http://localhost:8081` | Dev server the Debug app loads from. Must be an `http:` or `https:` URL. Ignored with `--release` or `--no-dev-server`. |
| `--no-dev-server` | Off | Launch the Debug app with the JavaScript bundled at build time instead of a dev server. `run` passes the launch argument `-NitroUINoDevServer YES` for it; pass that yourself when you open the Debug app another way. |
| `--arch`, `--jobs`, `--scratch-path` | See [`build`](#build) | Passed to the build. |
| `-- <args...>` | None | Arguments after `--` are passed to the app. |

`--build-only` and `--skip-build` can't be used together.

For a Debug build that uses a dev server, `run` first sends a `HEAD` request for `/client.js` to the server and stops if it gets no answer within 1.5 seconds. If the server runs on this Mac (`localhost`, `127.0.0.1`, `[::1]`, or `0.0.0.0`) and wasn't started by `nitro-ui-macos start` for this app, for example when it is upstream `nitro-ui start`, `run` warns that the app would load the iOS bundle. It then quits any running Debug or Release copy of the app, waits up to five seconds for it to exit, force-quits it if it hasn't, and launches the new build. A copy another user runs is left alone.

Without `--attach`, `run` waits one second after launch. If the app has exited by then, `run` prints its output; it fails if the app exited with a non-zero status or a signal, and prints `macOS app exited.` and succeeds if it exited with `0`. Otherwise it returns, and the app keeps running.

```sh
bunx nitro-ui-macos run -- --my-flag value
```

## `test`

Build the Debug app and run the app's harness tests inside it, like upstream `nitro-ui test` does on iOS and Android.

```sh
nitro-ui-macos test [file patterns...] [--skip-build] [-t <regex>] [--test-timeout <ms>] [--launch-timeout <ms>] [--reuse-servers] [--arch arm64|x86_64] [--jobs <n>] [--scratch-path <dir>]
```

Tests are written with [`nitro-ui-harness`](https://www.npmjs.com/package/nitro-ui-harness) in files named `*.harness.ts` or `*.harness.tsx`. They run in the app's Hermes runtime, so they can call native modules and render real AppKit views. Add the harness at the NitroUI version `nitro-ui-macos` supports:

```sh
bun add -d nitro-ui-harness@0.8.0
```

```tsx title="src/platform.harness.ts"
import { describe, expect, it } from 'nitro-ui-harness'
import { Platform } from 'nitro-ui-core'

describe('platform', () => {
  it('is macOS', () => {
    expect(Platform.OS).toBe('macos')
  })
})
```

| Option | Default | What it does |
| --- | --- | --- |
| `[file patterns...]` | Every test file | Regular expressions. Only files whose path relative to the app root matches one of them run. |
| `--skip-build` | Off | Run the last Debug build without building. Fails if there is no build yet. |
| `-t <regex>`, `--test-name-pattern <regex>` | Every test | Run only tests whose full name (the `describe` names and the test name, joined with spaces) matches. The others are reported as skipped. |
| `--test-timeout <ms>` | `5000` | Default timeout for each test and hook, in whole milliseconds. |
| `--launch-timeout <ms>` | `120000` | How long to wait for the app to connect after a launch, in whole milliseconds. |
| `--reuse-servers` | Off | Use a test server that is already listening on its port, and leave it running. |
| `--arch`, `--jobs`, `--scratch-path` | See [`build`](#build) | Passed to the build. |

`test` builds the Debug app, starts the app's test servers, and hands the run to the installed harness. The harness bundles the test files for macOS, launches the app, runs one file at a time in a fresh JavaScript runtime, and prints each test's result with a summary. `test` exits with status `1` when a test or a file failed.

- **Launches.** The app starts with `-NitroUIDevServerURL <harness address> -NitroUITestRun YES`, which makes the Debug launcher open that address without remembering it. A running Debug or Release copy of the app is quit first, as with [`run`](#run). If the app crashes or stops responding, the test that was running fails, the app is relaunched, and the run continues with the next file. If the app exits before it connects, at launch for example, the run stops within a few seconds instead of waiting for `--launch-timeout`. The app is quit when the run ends.
- **Stopping a run.** Ctrl+C, `SIGTERM`, and `SIGHUP` stop the app and the test servers, and `test` exits with 128 plus the signal's number. That also holds if only `test` or only its worker process is killed with `SIGKILL`: the other one cleans up. Killing both at once leaves the app and the servers running; the next run replaces the app, and stops with `Port <port> is already in use` for a leftover server.
- **Focus.** A test run stays in the background: the `main.swift` that `init` writes uses the accessory activation policy and doesn't activate the app when `NitroUIAppDelegate.isTestRun` is true, so the app doesn't take focus or get a Dock icon, and its window opens behind the window you are working in. In an app created before this, make the same two changes in `macos/Sources/<Product>/main.swift`, or test runs take focus:

  ```swift
  // In applicationDidFinishLaunching:
  if Self.isTestRun == false {
    NSApp.activate(ignoringOtherApps: true)
  }
  // In main():
  app.setActivationPolicy(NitroUIAppDelegate.isTestRun ? .accessory : .regular)
  ```

- **Output.** JavaScript `console` output is printed with the results of the file that logged it. The app's stdout and stderr go to `.nitro/macos/logs/test.log`.
- **Test servers.** Host processes the tests call, such as a local HTTP server, are listed in `app.json` as upstream reads them. `test` starts each one from the app root, waits until its port accepts connections, and stops it after the run, together with any process it started. A server gets two seconds to exit and is then killed. Each command has to stay in the foreground until it is stopped, and each server needs its own port. If something is already listening on a port, `test` stops with `Port <port> is already in use` instead of running the tests against an unknown server; pass `--reuse-servers` to use it. A server that exits during the run fails the run. Make your servers listen on `127.0.0.1` only, unless a device on the network has to reach them: a server on every interface is open to the network for as long as the tests run.

  ```json title="app.json"
  {
    "harness": {
      "servers": [{ "command": ["bun", "test-server/server.ts"], "port": 9876 }]
    }
  }
  ```

- **Platform files.** The harness runs `name.ios.harness.ts` only on iOS and `name.android.harness.ts` only on Android, and it asks for the iOS files here, because the Mac app loads the iOS bundle built for macOS. A file that should run on iOS but not on macOS has to check `Platform.OS` itself. `Platform.OS` is `'macos'` in the tests, as in the app.

Without a `macos/config.json`, `test` says to run `init` first. Without `nitro-ui-harness` installed, it stops with `nitro-ui-harness is not installed in <app>` before it builds. Snapshots and module mocking are not supported by the harness.

## `package`

Build a Release app and a `.dmg`, and optionally sign and notarize them.

```sh
nitro-ui-macos package [--arch arm64|x86_64] [--jobs <n>] [--scratch-path <dir>] [--sign <identity>] [--notarize <keychain-profile>] [--output <path.dmg>] [--no-dmg]
```

| Option | Default | What it does |
| --- | --- | --- |
| `--sign <identity>` | Ad hoc | Code signing identity, such as `Developer ID Application: Your Name (TEAMID1234)`. Enables the hardened runtime and a secure timestamp. |
| `--notarize <profile>` | Off | `notarytool` keychain profile. Requires `--sign`. |
| `--output <path.dmg>` | `macos/build/release/<Name>-<version>.dmg` | Path of the `.dmg`, relative to the app root. |
| `--no-dmg` | Off | Produce only the signed `.app`, notarized and stapled with `--notarize`. Can't be combined with `--output`. |
| `--arch`, `--jobs`, `--scratch-path` | See [`build`](#build) | Passed to the Release build. |

See [Code signing and notarization](building-and-distributing.md#code-signing-and-notarization) for the full flow.

## Environment variables

| Variable | Used by | What it does |
| --- | --- | --- |
| `NITRO_DEV_SERVER_URL` | `start`, `run` | Dev server URL. `start` takes its port when `--port` isn't set; `run` uses it when `--server` isn't set. |
