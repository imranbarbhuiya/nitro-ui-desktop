# Contributing to nitro-ui-macos

This document explains how to keep `nitro-ui-macos` and `nitro-ui-desktop` in sync with new upstream NitroUI releases without modifying upstream NitroUI files.

## Upgrading to a new NitroUI version

1. **Audit upstream changes from npm tarballs**

   Run the upstream diff script against the target NitroUI version (it defaults `--from` to `SUPPORTED_NITRO_UI_VERSION` in `packages/nitro-ui-macos/src/versions.ts`):

   ```sh
   bun scripts/macos/check-upstream.ts <target-version>
   ```

   To compare two arbitrary npm versions:

   ```sh
   bun scripts/macos/check-upstream.ts 0.3.0 --from 0.2.1
   ```

   The script downloads the official npm tarballs for each NitroUI package and reports:
   - Added, removed, or changed `.nitro.ts` spec members across `nitro-ui-core`, `nitro-ui-runtime`, `nitro-networking`, `nitro-ui-dev`, `nitro-ui-glass`, `nitro-ui-navigation`, and `nitro-ui-renderer`
   - Changes in shared Swift or C++ files linked by `packages/nitro-ui-macos/src/prepare.ts`
   - Changes in iOS Swift files alongside their macOS counterparts in `packages/nitro-ui-macos/native/`
   - Changes in upstream `Package.swift` manifests
   - Changes in bundler files overridden by `nitro-ui-macos` (`inlinePlatform.ts`, `dev.ts`, `release.ts`)
   - Any `nitro-core` version bump across the packages

   The script exits with a non-zero code whenever relevant changes exist and exits `0` when no Mac update work is needed.

2. **Update Mac overlays and bundler shims**

   - Apply any required Swift/AppKit changes in `packages/nitro-ui-macos/native/`.
   - Update `packages/nitro-ui-macos/src/prepare.ts` if upstream `Package.swift` targets, linked shared files, or C++ flags changed.
   - Update `packages/nitro-ui-macos/src/inlinePlatform.ts`, `src/start.ts`, or `src/build.ts` if upstream `nitro-ui-bundler` changed its CLI flags or `inlinePlatform` plugin contract.
   - Update `packages/nitro-ui-macos/PARITY.md` for every added, removed, or renamed `.nitro.ts` spec member.

3. **Bump exact pinned versions**

   - Update `SUPPORTED_NITRO_UI_VERSION` and `SUPPORTED_NITRO_CORE_VERSION` in `packages/nitro-ui-macos/src/versions.ts`.
   - Update dependency versions in `packages/nitro-ui-macos/package.json` and `packages/nitro-ui-desktop/package.json`.
   - Re-run `nitrogen` in `packages/nitro-ui-desktop` (`bun run --cwd packages/nitro-ui-desktop specs`) if `nitro-core` / `nitrogen` changed.

4. **Verify everything**

   - Run `bun run --cwd packages/nitro-ui-macos typecheck` and `bun test packages/nitro-ui-macos/test` (this includes the `PARITY.md` drift check and cross-platform iOS/Android import safety checks).
   - Run `bun run --cwd packages/nitro-ui-desktop typecheck`.
   - Build `apps/macos-example` in Debug and Release (`bun run --cwd apps/macos-example nitro-ui-macos build` and `--release`) and run its self-test suite (`NITRO_MACOS_SELF_TEST=1`).
   - Pack tarballs for `nitro-ui-macos` and `nitro-ui-desktop` and verify a fresh consumer app created with `create-nitro-ui@<target-version>` builds cleanly.

## Note on upstream CI workflows

Upstream workflows (`.github/workflows/typecheck.yml`, `app.yml`, and `platforms.yml`) are left untouched so this branch stays cleanly rebaseable against upstream `main`:

- On pull requests in forks where `NUCLEO_LICENSE_KEY` or `ADC_API_KEY` secrets are not configured, upstream's `docs` typecheck job and `harness` Android job may fail due to missing upstream secrets.
- macOS desktop verification runs in its own isolated workflow: `.github/workflows/macos-desktop.yml`.
