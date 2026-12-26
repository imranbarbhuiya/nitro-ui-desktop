# Contributing

## Set up

You need macOS with Xcode 27+ (Swift 6.4+) and Bun. See [AGENTS.md](AGENTS.md) for the repository layout and rules.

```sh
bun install
bun run typecheck
bun run test
```

`apps/macos-example` is the self-test app and `apps/macos-demo` is the demo. Build and run the self-tests with the display awake, because some checks need it:

```sh
cd apps/macos-example
bun run self-test
bun run self-test:release
```

Add a self-test for each behavior you change, and check that it fails without your change.

## Support a new NitroUI version

Read [packages/nitro-ui-macos/CONTRIBUTING.md](packages/nitro-ui-macos/CONTRIBUTING.md). CI checks npm daily and fails when a newer NitroUI version needs work.

## Release

1. Set the same version in `packages/nitro-ui-macos/package.json`, `packages/nitro-ui-desktop/package.json` and `packages/nitro-ui-windows/package.json` and in both optional peer dependencies of `nitro-ui-desktop` (`nitro-ui-macos` and `nitro-ui-windows`). Run `bun install` and push the change and its `bun.lock` update to `main`.
2. Wait for the `CI` workflow to pass for that commit, and merge nothing else until it has.
3. Push the tag `v<version>` on that commit. GitHub Actions checks the versions, that the tagged commit is on `main`, and that `CI` passed for it, then publishes all three packages with provenance.

If the tag was pushed before `CI` passed, re-run the failed release workflow once it has.

## Pull requests from forks

CI's macOS jobs run on GitHub-hosted larger runners (`xcode-27`), which are billed by the minute, so they don't run automatically for pull requests from forks; the Windows jobs, on standard runners, do. A maintainer reviews the change, pushes it to a branch in this repository, and runs the `CI` workflow on that branch with "Run workflow".
