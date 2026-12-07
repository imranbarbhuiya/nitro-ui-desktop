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

1. Set the same version in both `packages/*/package.json` files and in `nitro-ui-desktop`'s `peerDependencies["nitro-ui-macos"]`, and push to `main`.
2. Wait for the `CI` workflow to pass.
3. Push the tag `v<version>`. GitHub Actions publishes both packages with provenance.
