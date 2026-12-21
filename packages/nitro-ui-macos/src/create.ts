import { createApp, type CreateAppOptions } from '#tooling/create'
import { version } from '../package.json'
import { initMacOS } from './init'
import { prepareMacOS } from './prepare'

export interface CreateOptions extends CreateAppOptions {
  /** Stages the installed app; tests replace it. */
  prepare?: (root: string) => Promise<unknown>
}

export async function createMacOSApp(options: CreateOptions): Promise<void> {
  const prepare = options.prepare ?? prepareMacOS
  await createApp(options, {
    platform: 'macOS',
    packageName: 'nitro-ui-macos',
    packageVersion: version,
    init: initMacOS,
    prepare: (root) => prepare(root),
    nextSteps: ['bun run macos:start   # start the dev server, then press d to build and launch the macOS app'],
  })
}
