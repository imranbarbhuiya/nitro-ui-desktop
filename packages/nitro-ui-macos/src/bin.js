#!/usr/bin/env bun
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

if (process.versions.bun) {
  await import('./cli.ts')
} else {
  const result = spawnSync('bun', [fileURLToPath(import.meta.url), ...process.argv.slice(2)], {
    stdio: 'inherit',
  })
  if (result.error) {
    console.error('nitro-ui-macos requires Bun (https://bun.com/docs/installation).')
    console.error('Install Bun and ensure `bun` is in PATH, then re-run this command.')
    process.exitCode = 1
  } else {
    process.exitCode = result.status ?? 1
  }
}
