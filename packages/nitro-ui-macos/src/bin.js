#!/usr/bin/env bun

if (process.versions.bun) {
  await import('./cli.ts')
} else {
  console.error('nitro-ui-macos requires Bun. This command was launched with Node.js.')
  console.error('Install Bun from https://bun.com/docs/installation')
  console.error('Run `bun install` in your app directory, then use `bun run nitro-ui-macos <command>`.')
  process.exitCode = 1
}
