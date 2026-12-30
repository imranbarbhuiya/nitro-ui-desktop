# NitroUI Desktop monorepo

Bun workspace for the native macOS (AppKit) and Windows (WinUI 3) targets and the shared desktop API package for NitroUI.

## Layout

- `packages/nitro-ui-macos/` — macOS renderer overlays (`native/`), Rolldown platform transform (`src/inlinePlatform.ts`, `src/preload.ts`), CLI (`src/cli.ts`: `create`, `init`, `prepare`, `start`, `build`, `run`, `test`, `package`), unit tests (`test/`), shipped user guides (`docs/`), shipped templates including the app agent skill (`templates/`), and `PARITY.md`.
- `packages/nitro-ui-windows/` — Windows target. CLI (`src/cli.ts`: `create`, `doctor`, `init`, `prepare`, `start`, `build`, `run`, `package`; `start` runs the dev server on 127.0.0.1 only, `src/loopbackServer.ts`), the Windows nitrogen pass that rewrites specs to C++ (`src/specRewrite.ts`, `src/nitrogenPass.ts`), throwing stubs for classes with no Windows implementation (`src/stubs.ts`), the generated CMake project (`src/cmake.ts`), the bundle worker (the shared `packages/desktop-tooling/src/bundleWorker.ts`; its preload hands a Release bundle nitro-hermes-windows64's x64 hermesc and shermes, `src/hermesCompilers.ts`, as `nitro-hermes` gives none on an ARM64 PC), which lists `src/runtimeFirst.ts` (the shared `desktop-tooling` plugin that makes a bundle run `nitro-ui-runtime` before anything else the entry imports, as the dev client does with a dev server) ahead of the app's bundler plugins, Windows App SDK restore (`src/windowsAppSdk.ts`), `package` (`src/packaging.ts`: a self-contained Release layout with the Windows App Runtime and the C++ runtime next to the exe, as a zip or an MSIX, signed with signtool), the C++ that runs NitroUI on Windows (`native/`: nitro-core platform files, NitroUICore implementations, the Hermes runtime, the WinUI 3 app host and its `AppHost` API in `host/`, the Debug-only dev tools in `nitro-ui-dev/` (dev bundle loader and saved bundles, server launcher, error sheet symbolicated by the dev server, dev menu, loading pill, toast; `check:release` verifies none of it reaches a Release build), the WinUI 3 renderer in `nitro-ui-renderer/` with the `NitroPanel` IDL, and the navigation, glass and links classes the default template uses), `PARITY.md` (generated from the macOS matrix's member list, kept by hand since), and unit tests (`test/`). Classes listed in `src/implementations.ts` have Windows implementations; every other class is a generated stub. XAML is only touched on the UI thread: views finalized on Hermes' GC thread hand their XAML to it. `prepare` stages everything under the app's `.nitro/windows/` with junctions and never writes into `node_modules`; generated bindings are never committed.
- `packages/desktop-tooling/` — private `@nitro-ui-desktop/tooling`, never published: the CLI code that isn't specific to one desktop platform (`create.ts`, the `create` command each CLI gives its own `init`, `prepare` and next steps, `bundleWorker.ts`, which bundles for `build`, `appConfig.ts`, which reads `app.json`, `cliArguments.ts`, `inlinePlatform.ts`, the bundler override, `devServerKeys.ts` for keys a CLI adds to the dev server's terminal, `harness.ts` for running `nitro-ui-harness` tests and their test servers, `versions.ts` pins, `files`, `packageDirectory`, `run`, `toolOutput`, `init` helpers). CLIs import it as `#tooling/*` (the `imports` field resolves it from the workspace), and `scripts/pack.ts` copies it into each CLI's tarball as `src/shared/`.
- `packages/nitro-ui-desktop/` — desktop APIs and native controls (`src/`, `macos/`, generated bindings in `nitrogen/generated/`, platform coverage in `PARITY.md`).
- `apps/macos-example/` — 17-screen gallery and in-process self-test host (`SelfTestRunner`). It also hosts upstream NitroUI's harness suite: `upstream/` (gitignored) is fetched by `scripts/macos/upstream-harness.ts`, and `app.json` names the suite's test servers.
- `apps/windows-example/` — Windows example (a Counter tab with a runtime reload button; a Desktop tab demonstrating the ten desktop APIs; a Gallery tab with an SVG image, a Liquid Glass card, a bundled font, masked views and Linking checks; a Scroll tab with a vertical list and a horizontal chip row; an Input tab with single-line, filtered and multiline text inputs; a Gestures tab with long-press, tap, double-tap and pan targets and a scroll view that cancels a long press; a Motion tab whose box `View.animate` and `View.animateSpring` fade, move and grow; a Nesting tab with gestures around reordered items, a text field and a scroll view; a List tab with a 100,000-row list of self-sizing, tappable rows, text fields and pictures, and the scenes the list checks switch to) and its in-process self-test (`windows/native/SelfTest.cpp`, with the JS probe in `src/selfTestProbe.ts`, and the networking tests ported from upstream's harness in `src/networkTests/`, run against `test-server/server.ts`); `scripts/checkRelease.ts` checks a Release build carries no development-only code, and `scripts/checkPackage.ts` that what `package` lays out runs on its own runtime.
- `apps/macos-demo/` — NitroUI Desktop Lab demo app and autopilot tour (`DemoAutopilot`). `bun run captures` there saves the website's real captures of the app into `site/src/assets/captures/`. It also builds for Windows from the same `src/`, with four of the screens; `scripts/captures-windows.ps1` captures those.
- `apps/cross-platform-example/` — upstream `create-nitro-ui` app initialized with `nitro-ui-macos init`, sharing one `src/` tree across iOS and macOS.
- `site/` — the nitrodesktop.com website (Fumadocs on TanStack Start, deployed as a Cloudflare Worker). A standalone package with its own `bun.lock`, not part of the root workspace. It renders the guides in `packages/nitro-ui-macos/docs/` and `PARITY.md` in place; the sidebar lives in `site/src/lib/guides.ts`.
- `scripts/pack.ts` — packs (`--destination`) or stages (`--stage`, for `npm publish`) a package; CI and releases pack through it. `nitro-ui-macos`'s and `nitro-ui-windows`' `prepack` refuses a direct `npm pack` or `bun pm pack`, which would miss the shared tooling.
- `scripts/macos/check-upstream.ts` — compares upstream NitroUI npm tarballs against the pinned version in `packages/desktop-tooling/src/versions.ts`.
- `scripts/macos/upstream-harness.ts` — fetches upstream NitroUI's harness test suite at the commit pinned for the supported NitroUI version (`UPSTREAM_SUITE_COMMITS` in `scripts/upstreamHarness.ts`; macOS only, it extracts with `/usr/bin/tar`) and runs it in the Debug macOS example with `nitro-ui-macos test`, skipping the tests in `scripts/macos/upstream-harness-skip.jsonc`. Unit tests for repository scripts are in `scripts/test/`.
- `config/` — shared TypeScript configs (`tsconfig.json`, `tsconfig.hermes.json`).
- `.github/workflows/` — actions pinned by commit SHA; `ci.yml` (checks, example Debug/Release self-tests, upstream NitroUI's harness suite in the Debug example, consumer tarball builds, iOS simulator consumer check, Windows x64 and ARM64 self-tests and packaging; its macOS jobs are skipped for fork pull requests, as they run on `xcode-27`, GitHub-hosted larger runners billed by the minute, while the Windows jobs, on standard runners, run for them; maintainers push a reviewed fork change to a branch here and run it with `workflow_dispatch`), `continuous-delivery.yml` (npm publish, GitHub Release and website deploy on `v*` tags), `upstream.yml` (daily npm check), `site.yml` (website lint, typecheck and build when `site/` or the guides change; on `main` it also deploys the website), `deploy-site.yml` (the website deploy that `site.yml` and a release both call: `main`'s `site/` with the guides, `PARITY.md` and API types from the latest `v*` tag), `captures.yml` (builds the demo app and uploads its website captures).

## Requirements

- macOS with Xcode 27 or newer (Swift 6.4+) for native builds and self-tests
- For the Windows target: Windows 10/11 x64 or Windows 11 ARM64 with the toolchain `nitro-ui-windows doctor` checks (see `packages/nitro-ui-windows/README.md`)
- Bun (CI uses the version in `.github/workflows/ci.yml`)

## Commands

Run from the repository root:

```sh
bun install
bun run typecheck        # typechecks packages/*, apps/*, and scripts/
bun run test             # runs `bun test test` in packages/desktop-tooling, packages/nitro-ui-macos and packages/nitro-ui-windows, and `bun test ./scripts/test`
bun run check-upstream <version>
```

Regenerate Nitrogen bindings in `packages/nitro-ui-desktop` after editing `.nitro.ts` specs:

```sh
bun run --cwd packages/nitro-ui-desktop specs
```

Run the native self-test suite with the display awake (some checks skip on asleep/headless displays; exit `0` = all passed, exit `2` = zero failures with display-asleep skips):

```sh
cd apps/macos-example
bun run self-test
bun run self-test:release
```

Run upstream NitroUI's harness suite (MMKV, fetch, streaming, WebSocket, List) in the Debug example. It launches the app in the background and takes about half a minute after the build. The suite's two test servers listen on ports 9876 and 9877 on every network interface while it runs, so run it on networks you trust:

```sh
bun scripts/macos/upstream-harness.ts run            # fetches the suite at its pinned commit if needed, builds, runs
bun scripts/macos/upstream-harness.ts run --skip-build
```

On Windows, the Windows example's self-test (exit `0` = all passed, `2` = a check failed). It sends no input to other windows: UI Automation calls and keyboard messages go to its own window, synthetic touch and pen input runs only where its own window is on top, and real mouse input (`SendInput`) brings its window to the foreground and runs only where its own window is under the pointer. So the self-test **moves the mouse pointer** (it puts it back afterwards) and takes the foreground: leave the mouse alone while it runs. Where another window covers it, those checks are reported as skipped. CI fails on a skipped check, with the exceptions in `scripts/windows/checkSkips.ts`: the glass blur check where acrylic draws its fallback color, and on ARM64 up to three checks another app's window got in the way of. It also starts the networking tests' server (`bun test-server/server.ts`, so `bun` must be on `PATH`) on free loopback ports, and stops it when it ends.

```sh
cd apps/windows-example
bun run self-test
bun run self-test:release
bun run check:release    # after both builds
```

Only set `NITRO_WINDOWS_SELF_TEST_CLIPBOARD=1` on a disposable Windows runner. Those checks replace the system clipboard and clear it afterwards. The default self-test leaves clipboard contents alone.

Work on the website from `site/`:

```sh
bun install              # at the root first: the docs' type hovers check code samples against packages/nitro-ui-desktop
cd site
bun install
bun run dev              # local dev server
bun run build            # checks the guides (sidebar, links, anchors), then prerenders to dist/client
bun run preview          # serves the build through wrangler dev
```

A new guide in `packages/nitro-ui-macos/docs/` must be added to the sidebar in `site/src/lib/guides.ts`, or the site build fails. The site deploys from `main` but takes the guides from the latest `v*` tag, so a sidebar entry for a guide no tag has yet breaks the deploy: land the entry with the release that ships the guide.

Inspect what will ship on npm before releasing:

```sh
bun scripts/pack.ts packages/nitro-ui-macos --dry-run
bun scripts/pack.ts packages/nitro-ui-desktop --dry-run
bun scripts/pack.ts packages/nitro-ui-windows --dry-run
```

## How the native renderer relates to upstream

- `packages/desktop-tooling/src/versions.ts` pins exact supported `nitro-ui-*` (`SUPPORTED_NITRO_UI_VERSION`) and `nitro-core` (`SUPPORTED_NITRO_CORE_VERSION`) versions. `prepare` and `start` enforce them against installed `node_modules`.
- `packages/nitro-ui-macos/src/prepare.ts` stages symlinks to shared C++, Nitrogen-generated bridges, and cross-platform Swift sources from installed upstream packages into `.nitro/macos/native/`, then overlays AppKit implementations from `packages/nitro-ui-macos/native/`. Upstream files in `node_modules` are never modified.
- `start` and `build` preload `packages/nitro-ui-macos/src/preload.ts` into the installed `nitro-ui-bundler` to swap in `src/inlinePlatform.ts` (the shared `inlineDesktopPlatform` bound to `'macos'`) so `Platform.OS` and `Platform.select` resolve for `'macos'` without forking the bundler. In the framework modules `rendererIOSModules` lists (`packages/desktop-tooling/src/inlinePlatform.ts`), `Platform` reads as `'ios'`: they turn on behaviour for iOS that the desktop renderers have too.
- `build` bundles through `packages/desktop-tooling/src/bundleWorker.ts`, which lists the CLI's `src/runtimeFirst.ts` ahead of the app's bundler plugins. It makes the bundle run `nitro-ui-runtime` before anything else the entry imports, as the dev client does with a dev server, so a module imported ahead of it still finds `console` and the other globals.
- An app with `*.widget.tsx` files gets a WidgetKit extension: `src/widgets.ts` reads their metadata and which native modules they import, `prepare.ts` generates its SwiftPM targets, and `build.ts` assembles `Contents/PlugIns/NitroUIWidgets.appex`. Sign it before the app, and the app then without `--deep`, which would replace the extension's entitlements. macOS registers it only with `CFBundleSupportedPlatforms` in both `Info.plist` files and after `lsregister` and `pluginkit` ran, which `run` does.
- On Windows the app itself serves its widgets: the MSIX registers `<App>.exe -NitroUIWidgetProvider` as a COM server, which runs `widgets.hbc` without a window and draws each timeline entry into one picture on an Adaptive Card. Redraw at most about once a minute, because the Widgets Board blanks every picture briefly on each update. Registering the package works only from a signed-in session, not over ssh; `-NitroUIWidgetPreview <directory>` draws the widgets anywhere.
- `scripts/macos/check-upstream.ts` downloads upstream npm tarballs and exits non-zero when relevant spec, shared-native, iOS-counterpart, `Package.swift`, `nitro-core`, or bundler changes exist. `.github/workflows/upstream.yml` runs it daily and opens or updates one "Port NitroUI <version>" issue with the result.
- `packages/nitro-ui-macos/PARITY.md` lists every member of every `.nitro.ts` spec across the tracked upstream NitroUI packages. `packages/nitro-ui-macos/test/parity.test.ts` fails if any spec member drifts.
- Follow `packages/nitro-ui-macos/CONTRIBUTING.md` when upgrading to a new NitroUI release.
- `packages/nitro-ui-desktop` ships only `nitro-macos.json`. Both desktop CLIs read it. Keep `nitro.json` out of git and npm tarballs so upstream `nitro-ui prepare` ignores the package on iOS and Android. The `specs` script stages it temporarily while `nitrogen` runs.

## Release flow

Every release publishes all three packages, `nitro-ui-macos`, `nitro-ui-desktop` and `nitro-ui-windows`, at one version.

1. Set the same `"version"` in `packages/nitro-ui-macos/package.json`, `packages/nitro-ui-desktop/package.json` and `packages/nitro-ui-windows/package.json`, and set both optional peers (`nitro-ui-macos` and `nitro-ui-windows`) in `packages/nitro-ui-desktop/package.json` to that version. Each CLI checks its own pair during `prepare`. Run `bun install` and commit the `bun.lock` change with them (it records the workspace versions). Commit and push to `main`.
2. Wait for the `CI` workflow to pass for that commit. A push run can end as `startup_failure` even though its jobs pass; then run `ci.yml` on `main` with `workflow_dispatch`, as the release needs a run marked `success` for the commit. When no `xcode-27` runner is free, run the steps of its four jobs for that code on another Mac, then dispatch `ci.yml` on `main` with `skip-macos`. `ci.yml` cancels an older run on the same ref, so merge nothing to `main` until CI has passed for the release commit.
3. Push the tag `v<version>` on the release commit (its SHA, not whatever `main` points at later). `.github/workflows/continuous-delivery.yml` checks that all three `package.json` versions and both peer dependencies match the tag, that the tagged commit is on `main` with a passing `CI` run, then stages each package with `scripts/pack.ts --stage` and runs `npm publish <stage> --access public --provenance`, skipping a package whose version is already on npm, creates a GitHub Release with generated notes, and deploys the website to Cloudflare. If the tag was pushed before `CI` passed, re-run the failed release workflow once it has.
4. npm can take a few minutes to serve a new version after the job logs it as published; check `https://registry.npmjs.org/<package>` rather than `npm view`, which lags longer.

## Rules

- Keep new benchmarks and throwaway experiments out of the repository.
- Code that runs inside a React commit (a list's prop setters, on either platform) must never bind list rows: binding uses `flushSync`, which React does not allow there, and the row is left stale. Schedule the work instead, as `setAnchorItemId` does with `scheduleApply`.
- Never commit anything from upstream's test suite. `apps/macos-example/upstream/` is fetched and gitignored, and nothing from it goes into an npm tarball.
- The upstream suite is code CI runs on the `xcode-27` runner: its test servers as host processes, its tests inside the Debug app. Fetch it only by a full commit SHA in `UPSTREAM_SUITE_COMMITS`, never by tag or branch name, and add a release's commit only after reading the suite's and the test servers' diff.
- A test of the upstream suite goes on the skip list only for a by-design AppKit difference or an assumption of the test, with the reason. Fix a bug of ours instead of skipping its test.
- Do not hand-edit generated files: `packages/nitro-ui-desktop/nitrogen/generated/` (run `bun run --cwd packages/nitro-ui-desktop specs` instead) or disposable `.nitro/` directories.
- Do not add top-level desktop HybridObject lookups in `packages/nitro-ui-desktop` or break iOS/Android import safety in `packages/nitro-ui-macos` (`test/crossPlatformImport.test.ts` verifies this).
- Keep Debug dev tools (`NitroUIDev`) completely excluded from Release builds (CI checks the built binary with `nm`).
- Add unit tests in `packages/nitro-ui-macos/test/` for CLI, config, autolinking, and bundler changes, and self-tests in `apps/macos-example` for native behavior changes. Test platform-neutral tooling in `packages/desktop-tooling/test/`.
- Keep `packages/desktop-tooling` free of platform-specific code, and its `dependencies` at the same versions in every CLI that imports it (`test/cliPackages.test.ts` checks this); the copy in a CLI's tarball resolves the CLI's dependencies.
