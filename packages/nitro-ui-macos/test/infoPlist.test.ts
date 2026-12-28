import { describe, expect, test } from 'bun:test'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { runCapture } from '#tooling/run'
import { syncInfoPlist, widgetDataLocation } from '../src/build'
import { notMacOS } from './macosOnly'

const config = { name: 'My App', product: 'MyApp', bundleId: 'com.example.app', version: '1.2.3', buildNumber: '7', minimumMacOS: '13.0' }

async function readPlist(path: string): Promise<Record<string, unknown>> {
  const result = await runCapture(['plutil', '-convert', 'json', '-o', '-', path], { cwd: tmpdir() })
  return JSON.parse(result.stdout) as Record<string, unknown>
}

async function synced(release: boolean, source?: string, extra: Partial<Parameters<typeof syncInfoPlist>[0]> = {}): Promise<Record<string, unknown>> {
  const root = await mkdtemp(join(tmpdir(), 'nitro-macos-plist-'))
  try {
    let sourcePlist: string | undefined
    if (source !== undefined) {
      sourcePlist = join(root, 'Info.plist')
      await writeFile(sourcePlist, source)
    }
    const destination = join(root, 'Built.plist')
    await syncInfoPlist({ root: root, config: config, sourcePlist: sourcePlist, plistDestination: destination, hasIcon: true, release: release, ...extra })
    return await readPlist(destination)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
}

const customPlist = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>NSAppTransportSecurity</key><dict><key>NSExceptionDomains</key><dict/></dict>
  <key>NSBonjourServices</key><array><string>_mine._tcp</string></array>
  <key>NSLocalNetworkUsageDescription</key><string>Mine.</string>
</dict></plist>
`

describe('Info.plist', () => {
  test.skipIf(notMacOS)('Release gets the app keys and no dev server access', async () => {
    const plist = await synced(true)
    expect(plist).toMatchObject({ CFBundleName: 'My App', CFBundleExecutable: 'MyApp', CFBundleShortVersionString: '1.2.3', CFBundleIconFile: 'AppIcon' })
    expect(plist.NSAppTransportSecurity).toBeUndefined()
    expect(plist.NSBonjourServices).toBeUndefined()
    expect(plist.NSLocalNetworkUsageDescription).toBeUndefined()
  })

  test.skipIf(notMacOS)("app.json's scheme opens the app, unless the plist has URL types of its own", async () => {
    const extra = { config: { ...config, scheme: 'myapp' } }
    expect((await synced(true, undefined, extra)).CFBundleURLTypes).toEqual([{ CFBundleURLName: 'com.example.app', CFBundleURLSchemes: ['myapp'] }])
    const own = customPlist.replace('</dict></plist>', '<key>CFBundleURLTypes</key><array/></dict></plist>')
    expect((await synced(true, own, extra)).CFBundleURLTypes).toEqual([])
    expect((await synced(true)).CFBundleURLTypes).toBeUndefined()
  })

  test.skipIf(notMacOS)('an app with widgets says where their data is', async () => {
    const plist = await synced(true, undefined, { widgetData: widgetDataLocation(config, false) })
    expect(plist).toMatchObject({ NitroUIWidgetData: 'Library/Application Support/com.example.app/NitroWidgets', CFBundleSupportedPlatforms: ['MacOSX'] })
  })

  test.skipIf(notMacOS)('Debug may reach and discover dev servers on the local network', async () => {
    const plist = await synced(false)
    expect(plist.NSAppTransportSecurity).toEqual({ NSAllowsLocalNetworking: true })
    expect(plist.NSBonjourServices).toEqual(['_nitroui._tcp'])
    expect(plist.NSLocalNetworkUsageDescription).toBe('Find NitroUI dev servers on your network.')
  })

  test.skipIf(notMacOS)('Debug keeps what the app already declares', async () => {
    const plist = await synced(false, customPlist)
    expect(plist.NSAppTransportSecurity).toEqual({ NSExceptionDomains: {}, NSAllowsLocalNetworking: true })
    expect(plist.NSBonjourServices).toEqual(['_mine._tcp', '_nitroui._tcp'])
    expect(plist.NSLocalNetworkUsageDescription).toBe('Mine.')
  })
})
