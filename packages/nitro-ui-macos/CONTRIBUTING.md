# Contributing to nitro-ui-macos

This document explains how to keep `nitro-ui-macos` and `nitro-ui-desktop` in sync with new upstream NitroUI releases.

## Upgrading to a new NitroUI version

1. **Audit upstream changes from npm tarballs**

   Run the upstream diff script against the target NitroUI version (it defaults `--from` to `SUPPORTED_NITRO_UI_VERSION` in `packages/desktop-tooling/src/versions.ts`):

   ```sh
   bun run check-upstream <target-version>
   ```

   To compare two arbitrary npm versions:

   ```sh
   bun scripts/macos/check-upstream.ts 0.5.0 --from 0.4.0
   ```

   The script downloads the official npm tarballs for each tracked NitroUI package (`nitro-ui-core`, `nitro-links`, `nitro-ui-runtime`, `nitro-networking`, `nitro-mmkv`, `nitro-ui-dev`, `nitro-ui-glass`, `nitro-ui-navigation`, `nitro-ui-renderer`, `nitro-ui-bundler`, `nitro-hermes`, `nitro-ui-layout`, `nitro-ui-layout-starlight`, `nitro-ui-layout-yoga`, `nitro-ui-harness`, `nitro-ui-swiftui`, and `nitro-ui-widgets`) and reports:
   - Added, removed, or changed `.nitro.ts` spec members across those packages
   - Changes in shared Swift or C++ files linked by `packages/nitro-ui-macos/src/prepare.ts`
   - Changes in iOS Swift and Objective-C++ files alongside their macOS counterparts in `packages/nitro-ui-macos/native/`
   - Changes in upstream `Package.swift` manifests
   - Changes in the bundler files we replace or call (`bundle.ts`, `inlinePlatform.ts`, `dev.ts`, `release.ts`, `resolveOptions.ts`)
   - Changes in the `nitro-ui-harness` files `nitro-ui-macos test` depends on (the host's options and file search, and the in-app runner)
   - Any `nitro-core` version bump across the packages

   The script exits with a non-zero code whenever relevant changes exist and exits `0` when no Mac update work is needed.

2. **Update Mac overlays and bundler shims**

   - Apply any required Swift/AppKit changes in `packages/nitro-ui-macos/native/`.
   - Update `packages/nitro-ui-macos/src/prepare.ts` if upstream `Package.swift` targets, linked shared files, or C++ flags changed.
   - Update `packages/desktop-tooling/src/inlinePlatform.ts`, `packages/nitro-ui-macos/src/start.ts`, or `src/build.ts` if upstream `nitro-ui-bundler` changed its CLI flags or `inlinePlatform` plugin contract.
   - Update `packages/desktop-tooling/src/harness.ts` and `packages/nitro-ui-macos/src/testWorker.ts` if upstream `nitro-ui-harness` changed `runHarness`'s options, or how `nitro-ui test` launches the app.
   - Update `packages/nitro-ui-macos/PARITY.md` for every added, removed, or renamed `.nitro.ts` spec member.

3. **Bump exact pinned versions**

   - Update `SUPPORTED_NITRO_UI_VERSION` and `SUPPORTED_NITRO_CORE_VERSION` in `packages/desktop-tooling/src/versions.ts`.
   - Update dependency versions in `packages/nitro-ui-macos/package.json` and `packages/nitro-ui-desktop/package.json`.
   - Re-run `nitrogen` in `packages/nitro-ui-desktop` (`bun run --cwd packages/nitro-ui-desktop specs`) if `nitro-core` / `nitrogen` changed.

4. **Verify everything**

   - Run `bun run typecheck` and `bun run test` from the repo root (includes the `PARITY.md` drift check and cross-platform iOS/Android import safety checks).
   - Build and run `apps/macos-example` self-tests in Debug and Release (`bun run --cwd apps/macos-example self-test` and `self-test:release`) with the display awake.
   - Pin upstream's harness suite for the new version. The suite's test servers run as host processes and its tests run inside the Debug app, locally and on the CI Mac, so it is fetched by commit and only after it was read:
     1. Resolve the new tag's commit: `git ls-remote https://github.com/margelo/nitro-ui refs/tags/v<target-version>` (for an annotated tag, the `^{}` line).
     2. Read what changed since the commit pinned for the current version: `git diff <current-commit> <new-commit> -- apps/example/__tests__ apps/example/test-server apps/example/.env apps/example/app.json` in a clone of upstream. Look at everything the test servers do on the host, and at new files.
     3. Replace the entry in `UPSTREAM_SUITE_COMMITS` in `scripts/upstreamHarness.ts` with `'<target-version>': '<full 40-digit commit SHA>'`. Until then the script and a unit test fail with `No upstream commit is pinned for NitroUI <version>`.
     4. If upstream moved the suite or its test servers, update `SUITE_MEMBERS` in the same file and `harness.servers` in `apps/macos-example/app.json`.
   - Run the suite: `bun scripts/macos/upstream-harness.ts run`. It fetches the suite again, because the stamp in `apps/macos-example/upstream/VERSION` no longer matches the pinned release and commit.
   - Re-triage `scripts/macos/upstream-harness-skip.jsonc`. Remove entries the run reports as skipping no test (renamed or removed upstream) and entries that now pass. For each new failure, decide whether it is our bug (fix it), a by-design AppKit difference, or an assumption of the test (add it with the reason). A test file that can't even be bundled here goes under `files`. If a test imports another upstream package by relative path, add the package to `importedPackages` in `scripts/macos/upstream-harness.ts`.
   - Pack tarballs for `nitro-ui-macos` and `nitro-ui-desktop` and verify a fresh consumer app created with `create-nitro-ui@<target-version>` builds cleanly.
