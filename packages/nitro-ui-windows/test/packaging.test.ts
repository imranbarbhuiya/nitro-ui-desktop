import { describe, expect, test } from 'bun:test'
import { inflateSync } from 'node:zlib'
import {
  appxManifest,
  packageBaseName,
  isRuntimeOutput,
  parseFragment,
  parsePackageFormat,
  parseSigning,
  placeholderLogo,
  priConfig,
  presentServers,
  publisherDisplayName,
  redactedCommand,
  regFreeWinRTEntries,
  signCommand,
  testCertificateScript,
  withRegFreeWinRT,
} from '../src/packaging'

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

describe('appxManifest', () => {
  const manifest = appxManifest({ config: config, servers: parseFragment(fragment) })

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

  test('take one signing method, with the pfx password from the environment', () => {
    expect(parseSigning({})).toBeUndefined()
    expect(parseSigning({ cert: 'a.pfx' }, { NITRO_WINDOWS_CERT_PASSWORD: 'secret' })).toEqual({ kind: 'pfx', path: 'a.pfx', password: 'secret' })
    expect(parseSigning({ cert: 'a.pfx' }, { NITRO_WINDOWS_CERT_PASSWORD: '' })).toEqual({ kind: 'pfx', path: 'a.pfx', password: undefined })
    expect(parseSigning({ certThumbprint: 'ab cd'.repeat(1) + 'ef'.repeat(18) })).toEqual({ kind: 'thumbprint', thumbprint: `ABCD${'EF'.repeat(18)}` })
    expect(parseSigning({ testCert: true })).toEqual({ kind: 'test' })
    expect(() => parseSigning({ certThumbprint: 'abc' })).toThrow('40-digit')
    expect(() => parseSigning({ cert: 'a.pfx', testCert: true })).toThrow('Pass one of')
  })

  test('name the package after the executable and version', () => {
    expect(packageBaseName(config)).toBe('ExampleApp-1.2.3.0-x64')
    expect(publisherDisplayName('O=Org, CN=Someone')).toBe('Someone')
  })
})

describe('signing', () => {
  test('sign with SHA-256, a pfx or a store thumbprint, and an RFC 3161 timestamp when given', () => {
    expect(signCommand({ signtool: 'signtool.exe', file: 'a.msix', signing: { kind: 'pfx', path: 'c.pfx', password: 'pw' }, timestampUrl: 'http://ts.example' })).toEqual([
      'signtool.exe', 'sign', '/fd', 'SHA256', '/f', 'c.pfx', '/p', 'pw', '/tr', 'http://ts.example', '/td', 'SHA256', 'a.msix',
    ])
    expect(signCommand({ signtool: 'signtool.exe', file: 'a.exe', signing: { kind: 'thumbprint', thumbprint: 'AB' } })).toEqual([
      'signtool.exe', 'sign', '/fd', 'SHA256', '/sha1', 'AB', 'a.exe',
    ])
  })

  test('never show the pfx password', () => {
    expect(redactedCommand(['signtool', 'sign', '/p', 'pw', 'a.exe'])).toBe('signtool sign /p *** a.exe')
  })

  test('reuse or create a code-signing test certificate for the publisher in the user store', () => {
    const script = testCertificateScript("CN=O'Brien", 'C:\\out\\app.cer')
    expect(script).toContain("$subject = 'CN=O''Brien'")
    expect(script).toContain('Cert:\\CurrentUser\\My')
    expect(script).toContain('1.3.6.1.5.5.7.3.3')
    expect(script).toContain("Join-Path 'Cert:\\CurrentUser\\CA' $cert.Thumbprint")
    expect(script).toContain("-FilePath 'C:\\out\\app.cer'")
  })
})

describe('isRuntimeOutput', () => {
  test('leave out what the app wrote next to its executable while it ran', () => {
    expect(isRuntimeOutput('registered-fonts')).toBe(true)
    expect(isRuntimeOutput('registered-fonts\\0123.ttf')).toBe(true)
    expect(isRuntimeOutput('assets\\registered-fonts')).toBe(false)
    expect(isRuntimeOutput('main.hbc')).toBe(false)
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
