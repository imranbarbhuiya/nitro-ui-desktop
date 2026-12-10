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

   The script downloads the official npm tarballs for each tracked NitroUI package (`nitro-ui-core`, `nitro-links`, `nitro-ui-runtime`, `nitro-networking`, `nitro-mmkv`, `nitro-ui-dev`, `nitro-ui-glass`, `nitro-ui-navigation`, `nitro-ui-renderer`, `nitro-ui-bundler`, `nitro-hermes`, `nitro-ui-layout`, and `nitro-ui-layout-starlight`) and reports:
   - Added, removed, or changed `.nitro.ts` spec members across those packages
   - Changes in shared Swift or C++ files linked by `packages/nitro-ui-macos/src/prepare.ts`
   - Changes in iOS Swift files alongside their macOS counterparts in `packages/nitro-ui-macos/native/`
   - Changes in upstream `Package.swift` manifests
   - Changes in bundler files overridden by `nitro-ui-macos` (`inlinePlatform.ts`, `dev.ts`, `release.ts`)
   - Any `nitro-core` version bump across the packages

   The script exits with a non-zero code whenever relevant changes exist and exits `0` when no Mac update work is needed.

2. **Update Mac overlays and bundler shims**

   - Apply any required Swift/AppKit changes in `packages/nitro-ui-macos/native/`.
   - Update `packages/nitro-ui-macos/src/prepare.ts` if upstream `Package.swift` targets, linked shared files, or C++ flags changed.
   - Update `packages/desktop-tooling/src/inlinePlatform.ts`, `packages/nitro-ui-macos/src/start.ts`, or `src/build.ts` if upstream `nitro-ui-bundler` changed its CLI flags or `inlinePlatform` plugin contract.
   - Update `packages/nitro-ui-macos/PARITY.md` for every added, removed, or renamed `.nitro.ts` spec member.

3. **Bump exact pinned versions**

   - Update `SUPPORTED_NITRO_UI_VERSION` and `SUPPORTED_NITRO_CORE_VERSION` in `packages/desktop-tooling/src/versions.ts`.
   - Update dependency versions in `packages/nitro-ui-macos/package.json` and `packages/nitro-ui-desktop/package.json`.
   - Re-run `nitrogen` in `packages/nitro-ui-desktop` (`bun run --cwd packages/nitro-ui-desktop specs`) if `nitro-core` / `nitrogen` changed.

4. **Verify everything**

   - Run `bun run typecheck` and `bun run test` from the repo root (includes the `PARITY.md` drift check and cross-platform iOS/Android import safety checks).
   - Build and run `apps/macos-example` self-tests in Debug and Release (`bun run --cwd apps/macos-example self-test` and `self-test:release`) with the display awake.
   - Pack tarballs for `nitro-ui-macos` and `nitro-ui-desktop` and verify a fresh consumer app created with `create-nitro-ui@<target-version>` builds cleanly.
