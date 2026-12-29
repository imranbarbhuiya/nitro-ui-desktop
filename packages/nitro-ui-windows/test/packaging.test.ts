import { describe, expect, spyOn, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, sep } from 'node:path'
import { inflateSync } from 'node:zlib'
import { buildOutputAllowlist, cliVersion, outputHashes, outputStamp, outputStampProblem } from '../src/build'
import type { ResolvedWindowsConfig } from '../src/config'
import {
  appxManifest,
  CRT_FILES,
  crtDlls,
  drawWidgetPictures,
  isLicenseFile,
  missingCrtFiles,
  packageBaseName,
  parseFragment,
  parsePackageFormat,
  parseProxyStubs,
  placeholderLogo,
  priConfig,
  presentServers,
  regFreeWinRTEntries,
  vcRuntimeNote,
  withRegFreeWinRT,
} from '../src/packaging'
import { boardWidgets, WIDGET_PROVIDER_ARGUMENT } from '../src/widgets'
import { crtDirectory, pickCrtFolder, pickRedistVersion, visualStudioRedistDirectory } from '../src/vcRedist'

const fragment = `<?xml version="1.0" encoding="utf-8"?>
<Fragment xmlns="http://schemas.microsoft.com/appx/manifest/foundation/windows10">
  <Extensions>
    <Extension Category="windows.activatableClass.inProcessServer">
      <InProcessServer>
        <Path>Microsoft.UI.Xaml.dll</Path>
        <!-- <ActivatableClass ActivatableClassId="Commented.Out" ThreadingModel="both" /> -->
        <ActivatableClass ActivatableClassId="Microsoft.UI.Xaml.Application" ThreadingModel="both" />
        <ActivatableClass ActivatableClassId="Microsoft.UI.Xaml.Window" ThreadingModel="both" />
      </InProcessServer>
    </Extension>
    <Extension Category="windows.activatableClass.proxyStub">
      <ProxyStub ClassId="71201C0F-21E1-4B80-945F-7B0A10F90883">
        <Path>PushNotificationsLongRunningTask.ProxyStub.dll</Path>
        <Interface Name="IWnsPushNotifications" InterfaceId="25604D55-9B17-426F-9D67-2B11B3A65598" />
      </ProxyStub>
    </Extension>
    <Extension Category="windows.activatableClass.inProcessServer">
      <InProcessServer>
        <Path>wuceffectsi.dll</Path>
        <ActivatableClass ActivatableClassId="Microsoft.UI.Composition.SystemBackdrops.MicaController" ThreadingModel="both" />
      </InProcessServer>
    </Extension>
  </Extensions>
</Fragment>`

const exeManifest = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<assembly xmlns="urn:schemas-microsoft-com:asm.v1" manifestVersion="1.0">
  <assemblyIdentity type="win32" name="com.example.app" version="1.0.0.0" processorArchitecture="amd64"></assemblyIdentity>
</assembly>`

const config = {
  appId: 'com.example.app',
  publisher: 'CN=Example & Co, O=Example',
  version: '1.2.3.0',
  displayName: 'Example <App>',
  name: 'ExampleApp',
  minimumWindows: '10.0.19041.0',
}

describe('parseFragment', () => {
  test('read each in-process server and its classes, skipping comments and proxy stubs', () => {
    expect(parseFragment(fragment)).toEqual([
      {
        path: 'Microsoft.UI.Xaml.dll',
        classes: [
          { id: 'Microsoft.UI.Xaml.Application', threadingModel: 'both' },
          { id: 'Microsoft.UI.Xaml.Window', threadingModel: 'both' },
        ],
      },
      { path: 'wuceffectsi.dll', classes: [{ id: 'Microsoft.UI.Composition.SystemBackdrops.MicaController', threadingModel: 'both' }] },
    ])
  })

  test('keep only servers whose DLL is in the layout, matching names without case', () => {
    const servers = parseFragment(fragment)
    expect(presentServers(servers, ['Microsoft.ui.xaml.dll', 'other.dll']).map((server) => server.path)).toEqual(['Microsoft.UI.Xaml.dll'])
  })
})

describe('executable manifest', () => {
  test('add a <file> per DLL with registration-free WinRT classes before </assembly>', () => {
    const merged = withRegFreeWinRT(exeManifest, parseFragment(fragment))
    expect(merged).toContain(
      '  <file name="Microsoft.UI.Xaml.dll">\n    <activatableClass name="Microsoft.UI.Xaml.Application" threadingModel="both" xmlns="urn:schemas-microsoft-com:winrt.v1" />',
    )
    expect(merged.indexOf('<file name="wuceffectsi.dll">')).toBeLessThan(merged.indexOf('</assembly>'))
    expect(merged.trimEnd().endsWith('</assembly>')).toBe(true)
    expect(merged).not.toContain('ProxyStub')
  })

  test('refuse a manifest that already registers classes, or has no </assembly>', () => {
    const merged = withRegFreeWinRT(exeManifest, parseFragment(fragment))
    expect(() => withRegFreeWinRT(merged, parseFragment(fragment))).toThrow('already has activatable classes')
    expect(() => withRegFreeWinRT('<assembly>', [])).toThrow('no </assembly>')
  })

  test('escape names for XML', () => {
    expect(regFreeWinRTEntries([{ path: 'a&b.dll', classes: [{ id: 'X<Y>', threadingModel: 'both' }] }])).toContain('name="a&amp;b.dll"')
  })
})

describe('boardWidgets', () => {
  const steps = { kind: 'steps', displayName: 'Steps', description: 'Steps today.', families: ['small' as const, 'extraLarge' as const] }

  test('keeps the families the Widgets Board has a size for', () => {
    const warn = spyOn(console, 'warn').mockImplementation(() => {})
    try {
      expect(boardWidgets([steps, { ...steps, kind: 'lock', families: ['accessoryInline'] }])).toEqual([{ ...steps, families: ['small'] }])
      expect(warn).toHaveBeenCalledTimes(1)
    } finally {
      warn.mockRestore()
    }
  })

  test('refuses two widgets of one kind', () => {
    expect(() => boardWidgets([steps, steps])).toThrow('Two widgets use the kind "steps"')
  })
})

describe('appxManifest', () => {
  const manifest = appxManifest({ config: config, servers: parseFragment(fragment) })

  test('only desktop builds declare a startup task, initially disabled', () => {
    expect(manifest).not.toContain('desktop:')
    expect(manifest).not.toContain('xmlns:desktop')
    const desktop = appxManifest({ config: config, servers: parseFragment(fragment), desktop: true })
    expect(desktop).toContain('xmlns:desktop="http://schemas.microsoft.com/appx/manifest/desktop/windows10"')
    expect(desktop).toContain('IgnorableNamespaces="uap rescap desktop com"')
    expect(desktop).toContain('<desktop:Extension Category="windows.startupTask" Executable="ExampleApp.exe" EntryPoint="Windows.FullTrustApplication">')
    expect(desktop).toContain('<desktop:StartupTask TaskId="NitroDesktopStartup" Enabled="false" DisplayName="Example &lt;App&gt;" />')
    expect(desktop.indexOf('<desktop:Extension')).toBeLessThan(desktop.indexOf('</Application>'))
  })

  test('desktop MSIX maps toast clicks to a stable COM class scoped to this package identity', () => {
    expect(manifest).not.toContain('windows.toastNotificationActivation')
    expect(manifest).not.toContain('xmlns:com')
    expect(manifest).not.toContain('windows.comServer')
    const build = (changes: Partial<typeof config>, arch: 'x64' | 'arm64' = 'x64') =>
      appxManifest({ config: { ...config, ...changes }, servers: parseFragment(fragment), desktop: true, arch })
    const desktop = build({})
    const id = /ToastActivatorCLSID="([^"]+)"/.exec(desktop)?.[1]
    expect(id).toMatch(/^[A-F0-9]{8}-[A-F0-9]{4}-8[A-F0-9]{3}-[89AB][A-F0-9]{3}-[A-F0-9]{12}$/)
    expect(desktop).toContain('xmlns:com="http://schemas.microsoft.com/appx/manifest/com/windows10"')
    expect(desktop).toContain('<desktop:Extension Category="windows.toastNotificationActivation">')
    expect(desktop).toContain('<com:ExeServer Executable="ExampleApp.exe" DisplayName="Example &lt;App&gt;" Arguments="----AppNotificationActivated:">')
    expect(desktop).toContain(`<com:Class Id="${id}" DisplayName="Example &lt;App&gt;" />`)
    expect(desktop.indexOf('<com:Class')).toBeLessThan(desktop.indexOf('</Application>'))
    expect(build({ version: '2.0.0.0', name: 'Renamed' }, 'arm64')).toContain(`ToastActivatorCLSID="${id}"`)
    expect(build({ appId: 'com.example.other' })).not.toContain(`ToastActivatorCLSID="${id}"`)
    expect(build({ publisher: 'CN=Another' })).not.toContain(`ToastActivatorCLSID="${id}"`)
  })

  test("registers app.json's scheme, in lowercase as Windows wants it", () => {
    expect(manifest).not.toContain('windows.protocol')
    const linked = appxManifest({ config: { ...config, scheme: 'MyApp' }, servers: [] })
    expect(linked).toContain('<uap:Extension Category="windows.protocol">')
    expect(linked).toContain('<uap:Protocol Name="myapp" />')
    expect(linked.indexOf('<uap:Protocol')).toBeLessThan(linked.indexOf('</Application>'))
  })

  test('an app with widgets registers a provider and one definition per widget', () => {
    expect(manifest).not.toContain('com.microsoft.windows.widgets')
    const proxyStubs = parseProxyStubs(`<Package><Extensions>
<Extension Category="windows.activatableClass.proxyStub"><ProxyStub ClassId="93022121"><Path>Microsoft.Windows.Widgets.dll</Path></ProxyStub></Extension>
<Extension Category="windows.activatableClass.inProcessServer"><InProcessServer><Path>Microsoft.Windows.Widgets.dll</Path></InProcessServer></Extension>
</Extensions></Package>`)
    expect(proxyStubs).toHaveLength(1)
    const declarations = [
      { kind: 'steps', displayName: 'Steps & more', description: 'Steps today.', families: ['small' as const, 'large' as const] },
      { kind: 'focus', displayName: 'Focus', description: 'Focus today.', families: ['medium' as const] },
    ]
    const build = (desktop: boolean) => appxManifest({ config: config, servers: [], desktop: desktop, widgets: { declarations: declarations, proxyStubs: proxyStubs, pictured: new Set(['focus']) } })
    const widgets = build(false)
    expect(widgets).toContain('IgnorableNamespaces="uap rescap uap3 com"')
    const id = /<CreateInstance ClassId="([^"]+)"/.exec(widgets)?.[1]
    expect(widgets).toContain(`Arguments="${WIDGET_PROVIDER_ARGUMENT}">\n              <com:Class Id="${id}"`)
    expect(widgets.match(/<Definition /g)).toHaveLength(2)
    expect(widgets).toContain('<Definition Id="steps" DisplayName="Steps &amp; more" Description="Steps today.">')
    expect(widgets.match(/<Size Name="[a-z]+" \/>/g)).toEqual(['<Size Name="small" />', '<Size Name="large" />', '<Size Name="medium" />'])
    expect(widgets).toContain('<ProxyStub ClassId="93022121">')
    // Drawn pictures follow the theme. A widget without them shows the logo.
    expect(widgets.match(/<Screenshot Path="[^"]+"/g)).toEqual([
      '<Screenshot Path="Assets\\Square150x150Logo.png"',
      '<Screenshot Path="Assets\\Widget-focus-light.png"',
      '<Screenshot Path="Assets\\Widget-focus-dark.png"',
      '<Screenshot Path="Assets\\Widget-focus-light.png"',
    ])
    // Notifications and widgets are separate classes of one COM server extension.
    const both = build(true)
    expect(both.match(/Category="windows\.comServer"/g)).toHaveLength(1)
    expect(both.match(/<com:ExeServer /g)).toHaveLength(2)
    expect(both).not.toContain(`ToastActivatorCLSID="${id}"`)
  })

  test('describe a full-trust x64 desktop app with the config identity', () => {
    expect(manifest).toContain('<Identity Name="com.example.app" Publisher="CN=Example &amp; Co, O=Example" Version="1.2.3.0" ProcessorArchitecture="x64" />')
    expect(manifest).toContain('<PublisherDisplayName>Example &amp; Co</PublisherDisplayName>')
    expect(manifest).toContain('<DisplayName>Example &lt;App&gt;</DisplayName>')
    expect(manifest).toContain('Executable="ExampleApp.exe" EntryPoint="Windows.FullTrustApplication"')
    expect(manifest).toContain('MinVersion="10.0.19041.0"')
    expect(manifest).toContain('<rescap:Capability Name="runFullTrust" />')
  })

  test('register the runtime classes itself instead of depending on the runtime framework package', () => {
    expect(manifest).toContain('<Path>Microsoft.UI.Xaml.dll</Path>\n          <ActivatableClass ActivatableClassId="Microsoft.UI.Xaml.Application" ThreadingModel="both" />')
    expect(manifest).not.toContain('<PackageDependency')
  })
})

describe('options', () => {
  test('default to a zip and reject unknown formats', () => {
    expect(parsePackageFormat(undefined)).toBe('zip')
    expect(parsePackageFormat('msix')).toBe('msix')
    expect(() => parsePackageFormat('exe')).toThrow('Unknown --format "exe"')
  })

  test('name the package after the executable and version', () => {
    expect(packageBaseName(config)).toBe('ExampleApp-1.2.3.0-x64')
  })
})

describe('build output', () => {
  test('take only the executable, the bundles, the bootstrapper and assets, never what the app wrote while it ran', () => {
    expect(buildOutputAllowlist(config)).toEqual({
      required: ['ExampleApp.exe', 'main.hbc'],
      optional: ['Microsoft.WindowsAppRuntime.Bootstrap.dll', 'widgets.hbc'],
      directories: ['assets'],
    })
    const all = Object.values(buildOutputAllowlist(config)).flat()
    expect(all).not.toContain('registered-fonts')
  })

  const resolved = { ...config, entry: 'index.js', reactCompiler: false, bundlerPlugins: [] } as unknown as ResolvedWindowsConfig
  const files = { 'ExampleApp.exe': 'aa', 'main.hbc': 'bb', 'assets/font.ttf': 'cc' }
  const current = outputStamp({ cliVersion: '0.4.0', config: resolved, files: files })

  test('package --skip-build only what this CLI built from this config', () => {
    expect(outputStampProblem(current, current, 'App.exe')).toBeUndefined()
    // Key order does not matter.
    const reordered = outputStamp({ cliVersion: '0.4.0', config: Object.fromEntries(Object.entries(resolved).reverse()) as unknown as ResolvedWindowsConfig, files: files })
    expect(reordered.config).toBe(current.config)
  })

  test('refuse a missing, older, other-config or changed build with the reason', () => {
    expect(outputStampProblem(undefined, current, 'App.exe')).toStartWith('Cannot package App.exe with --skip-build: it has no build record')
    expect(outputStampProblem({ ...current, cli: '0.3.0' }, current, 'App.exe')).toContain('built by nitro-ui-windows 0.3.0, and this is 0.4.0')
    expect(outputStampProblem({ ...current, windowsAppSdk: '1.0' }, current, 'App.exe')).toContain('Windows App SDK 1.0')
    const otherVersion = outputStamp({ cliVersion: '0.4.0', config: { ...resolved, version: '9.9.9.0' }, files: files })
    expect(outputStampProblem(otherVersion, current, 'App.exe')).toContain('changed since it was built')
    expect(outputStampProblem({ ...current, files: { ...files, 'ExampleApp.exe': '00' } }, current, 'App.exe')).toContain('ExampleApp.exe changed since nitro-ui-windows built it')
    // New JS next to an old exe: a rebuild that bundled, then failed to compile.
    expect(outputStampProblem({ ...current, files: { ...files, 'main.hbc': '00' } }, current, 'App.exe')).toContain('main.hbc changed')
    expect(outputStampProblem({ ...current, files: { 'ExampleApp.exe': 'aa', 'main.hbc': 'bb' } }, current, 'App.exe')).toContain('assets/font.ttf is new since the build')
    expect(outputStampProblem({ ...current, files: { ...files, 'assets/old.png': 'dd' } }, current, 'App.exe')).toContain('assets/old.png is gone since the build')
    // A record from before files were recorded (the executable's hash only) does not match.
    expect(outputStampProblem({ cli: '0.4.0', windowsAppSdk: current.windowsAppSdk, config: current.config, executable: 'aa' }, current, 'App.exe')).toContain('are new since the build')
    expect(outputStampProblem({ ...current, cli: '0.3.0' }, current, 'App.exe')).toEndWith('Run `nitro-ui-windows package` without --skip-build.')
  })

  test('hash the allowlisted output files only, by relative path', async () => {
    const output = mkdtempSync(join(tmpdir(), 'nitro-output-'))
    try {
      writeFileSync(join(output, 'ExampleApp.exe'), 'exe')
      writeFileSync(join(output, 'main.hbc'), 'hbc')
      mkdirSync(join(output, 'assets', 'fonts'), { recursive: true })
      writeFileSync(join(output, 'assets', 'fonts', 'a.ttf'), 'font')
      mkdirSync(join(output, 'registered-fonts'))
      writeFileSync(join(output, 'registered-fonts', 'x.ttf'), 'runtime output')
      writeFileSync(join(output, 'ExampleApp.pdb'), 'symbols')
      const hashes = await outputHashes(output, config)
      expect(Object.keys(hashes)).toEqual(['ExampleApp.exe', 'assets/fonts/a.ttf', 'main.hbc'])
      expect(hashes['main.hbc']).toBe(createHash('sha256').update('hbc').digest('hex'))
    } finally {
      rmSync(output, { recursive: true, force: true })
    }
  })

  test("record the CLI's own version", async () => {
    expect(await cliVersion()).toMatch(/^\d+\.\d+\.\d+/)
  })
})

describe('C++ runtime', () => {
  test('take the newest Microsoft.VC*.CRT folder: VC145 (Visual Studio 2026) over VC143', () => {
    expect(pickCrtFolder(['Microsoft.VC143.CRT', 'Microsoft.VC143.CXXAMP', 'Microsoft.VC143.OpenMP'])).toBe('Microsoft.VC143.CRT')
    expect(pickCrtFolder(['Microsoft.VC143.CRT', 'Microsoft.VC145.CRT', 'Microsoft.VC145.OpenMP'])).toBe('Microsoft.VC145.CRT')
    expect(pickCrtFolder(['microsoft.vc145.crt'])).toBe('microsoft.vc145.crt')
    expect(pickCrtFolder(['Microsoft.VC145.OpenMP', 'onecore'])).toBeUndefined()
  })

  test('ship every C++ runtime DLL the executable imports: a redist that lacks one stops the package', () => {
    expect(missingCrtFiles(CRT_FILES.map((file) => file.toUpperCase()))).toEqual([])
    expect(missingCrtFiles(['vccorlib140.dll', ...CRT_FILES.filter((file) => file !== 'msvcp140_2.dll' && file !== 'concrt140.dll')])).toEqual(['msvcp140_2.dll', 'concrt140.dll'])
  })

  test('ship every DLL of the redist folder, the C++/CX and threads runtimes included', () => {
    expect(crtDlls([...CRT_FILES, 'vccorlib140.dll', 'vcruntime140_threads.dll', 'readme.txt'])).toEqual([...CRT_FILES, 'vccorlib140.dll', 'vcruntime140_threads.dll'].sort())
  })

  test("use the redist version Visual Studio names as its default, else the newest", () => {
    expect(pickRedistVersion('14.44.35112\r\n', ['14.44.35112', 'v143'])).toBe('14.44.35112')
    expect(pickRedistVersion(undefined, ['14.38.33130', '14.50.35710', 'v143'])).toBe('14.50.35710')
    expect(pickRedistVersion('14.10.0', ['14.9.1', '14.50.35710'])).toBe('14.50.35710')
    expect(pickRedistVersion(undefined, ['v143'])).toBeUndefined()
  })

  test('find the CRT in a Visual Studio 2026 layout (redist 14.52.37025, VC145) and a 2022 one (VC143)', async () => {
    const root = mkdtempSync(join(tmpdir(), 'nitro-vcredist-'))
    try {
      const vs2026 = join(root, '18', 'Enterprise')
      const redist2026 = join(vs2026, 'VC', 'Redist', 'MSVC', '14.52.37025')
      for (const folder of ['Microsoft.VC145.CRT', 'Microsoft.VC145.CXXAMP', 'Microsoft.VC145.OpenMP']) mkdirSync(join(redist2026, 'x64', folder), { recursive: true })
      mkdirSync(join(vs2026, 'VC', 'Redist', 'MSVC', 'v145'), { recursive: true })
      mkdirSync(join(vs2026, 'VC', 'Auxiliary', 'Build'), { recursive: true })
      writeFileSync(join(vs2026, 'VC', 'Auxiliary', 'Build', 'Microsoft.VCRedistVersion.default.txt'), '14.52.37025\r\n')
      // VsDevCmd's VCToolsRedistDir ends with a separator.
      expect(await crtDirectory(`${redist2026}${sep}`)).toBe(join(redist2026, 'x64', 'Microsoft.VC145.CRT'))
      expect(await visualStudioRedistDirectory(vs2026)).toBe(redist2026)

      const redist2022 = join(root, '2022', 'VC', 'Redist', 'MSVC', '14.44.35112')
      mkdirSync(join(redist2022, 'x64', 'Microsoft.VC143.CRT'), { recursive: true })
      expect(await crtDirectory(redist2022)).toBe(join(redist2022, 'x64', 'Microsoft.VC143.CRT'))
      expect(await crtDirectory(join(root, 'missing'))).toBeUndefined()
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})

describe('licences', () => {
  test('pick licence and notice files from a NuGet package', () => {
    expect(['license.txt', 'LICENSE.txt', 'NOTICE.txt', 'LICENSE', 'notice.md'].every(isLicenseFile)).toBe(true)
    expect(['Microsoft.UI.Xaml.dll', 'license-check.txt', 'README.md', 'build'].some(isLicenseFile)).toBe(false)
  })

  test('note which C++ runtime DLLs ship, where from, and on what terms', () => {
    const note = vcRuntimeNote('Microsoft.VC145.CRT', ['msvcp140.dll', 'vcruntime140.dll'])
    expect(note).toContain('Microsoft.VC145.CRT')
    expect(note).toContain('  msvcp140.dll\r\n  vcruntime140.dll')
    expect(note).toContain('unmodified')
    expect(note).toContain('valid Visual Studio')
  })
})

describe('priConfig', () => {
  test('merge each runtime PRI file with its own index, so its resources join the app map', () => {
    const xml = priConfig(['Microsoft.UI.Xaml.Controls.pri', 'Microsoft.UI.pri'])
    expect(xml.match(/<index /g)).toHaveLength(2)
    expect(xml).toContain('<index root="\\" startIndexAt="Microsoft.UI.Xaml.Controls.pri">')
    expect(xml.match(/<indexer-config type="PRI"\/>/g)).toHaveLength(2)
    expect(xml).toContain('<qualifier name="Language" value="en-US"/>')
  })
})

describe('placeholderLogo', () => {
  test('write a valid RGBA PNG of the requested size', () => {
    const png = placeholderLogo(44)
    expect([...png.subarray(0, 8)]).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
    expect(png.readUInt32BE(16)).toBe(44)
    expect(png.readUInt32BE(20)).toBe(44)
    const idatLength = png.readUInt32BE(33)
    expect(png.subarray(37, 41).toString('ascii')).toBe('IDAT')
    const pixels = inflateSync(png.subarray(41, 41 + idatLength))
    expect(pixels.length).toBe(44 * (44 * 4 + 1))
    // Transparent corner, opaque centre.
    expect(pixels[1 + 3]).toBe(0)
    expect(pixels[22 * (44 * 4 + 1) + 1 + 22 * 4 + 3]).toBe(255)
  })
})

// The app is a shell script here. x64 builds run on both x64 and ARM64 PCs.
test.skipIf(process.platform === 'win32')("draws an x64 build's widget pictures on either architecture", async () => {
  const directory = mkdtempSync(join(tmpdir(), 'nitro-widget-pictures-'))
  try {
    const executable = join(directory, 'App.exe')
    writeFileSync(executable, '#!/bin/sh\nmkdir -p "$2"\ntouch "$2/steps-medium-light.png" "$2/steps-medium-dark.png"\n', { mode: 0o755 })
    const assets = join(directory, 'layout', 'package', 'Assets')
    mkdirSync(assets, { recursive: true })
    const widgets = [{ kind: 'steps', displayName: 'Steps', description: 'Steps', families: ['medium' as const] }]
    expect([...(await drawWidgetPictures({ executable: executable, assets: assets, arch: 'x64', widgets: widgets }))]).toEqual(['steps'])
    expect(readdirSync(assets).toSorted()).toEqual(['Widget-steps-dark.png', 'Widget-steps-light.png'])
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
})
