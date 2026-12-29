import { describe, expect, test } from 'bun:test'
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  certificateRemovalScript,
  certificateThumbprint,
  importRecordPath,
  ownerRunning,
  parseImportRecord,
  parseInspection,
  parseSigning,
  pfxImportScript,
  pfxInspectScript,
  plannedImport,
  planLeftovers,
  removeLeftoverImports,
  scriptEnvironment,
  signCommand,
  storeCertificateScript,
  takeCertPassword,
  testCertificateScript,
  withoutCertPassword,
  withSigner,
  wrappedScript,
  type StoreEntry,
} from '../src/signing'

const SIGNER = 'A'.repeat(40)
const INTERMEDIATE = 'B'.repeat(40)

describe('parseSigning', () => {
  test('take one signing method', () => {
    expect(parseSigning({})).toBeUndefined()
    expect(parseSigning({ cert: 'a.pfx' })).toEqual({ kind: 'pfx', path: 'a.pfx' })
    expect(parseSigning({ certThumbprint: `ab cd${'ef'.repeat(18)}` })).toEqual({ kind: 'thumbprint', thumbprint: `ABCD${'EF'.repeat(18)}` })
    expect(parseSigning({ testCert: true })).toEqual({ kind: 'test' })
    expect(() => parseSigning({ certThumbprint: 'abc' })).toThrow('40-digit')
    expect(() => parseSigning({ cert: 'a.pfx', testCert: true })).toThrow('Pass one of')
  })
})

describe('signCommand', () => {
  test('sign with SHA-256 by thumbprint from the user store, and an RFC 3161 timestamp when given', () => {
    expect(signCommand({ signtool: 'signtool.exe', file: 'a.msix', thumbprint: 'AB', timestampUrl: 'http://ts.example' })).toEqual([
      'signtool.exe', 'sign', '/fd', 'SHA256', '/s', 'My', '/sha1', 'AB', '/tr', 'http://ts.example', '/td', 'SHA256', 'a.msix',
    ])
    expect(signCommand({ signtool: 'signtool.exe', file: 'a.exe', thumbprint: 'AB' })).toEqual(['signtool.exe', 'sign', '/fd', 'SHA256', '/s', 'My', '/sha1', 'AB', 'a.exe'])
  })

  test('never put a password or a .pfx on the command line', () => {
    const command = signCommand({ signtool: 'signtool.exe', file: 'a.exe', thumbprint: 'AB' })
    expect(command).not.toContain('/p')
    expect(command).not.toContain('/f')
  })
})

describe('the certificate password', () => {
  test('is taken out of the environment, whatever the case of its name, so no build child inherits it', () => {
    const env: Record<string, string | undefined> = { PATH: 'C:\\bin', nitro_windows_cert_password: 'hunter2' }
    expect(takeCertPassword(env)).toBe('hunter2')
    expect(env).toEqual({ PATH: 'C:\\bin' })
    expect(takeCertPassword(env)).toBeUndefined()
    expect(withoutCertPassword({ PATH: 'C:\\bin', NITRO_WINDOWS_CERT_PASSWORD: 'hunter2' })).toEqual({ PATH: 'C:\\bin' })
  })

  test('reaches only the script given it', () => {
    const base = { PATH: 'C:\\bin', NITRO_WINDOWS_CERT_PASSWORD: 'stale' }
    expect(scriptEnvironment(base, { PFX: 'a.pfx' })).toEqual({ PATH: 'C:\\bin', NITRO_PS_PFX: 'a.pfx' })
    expect(scriptEnvironment(base, { PFX: 'a.pfx' }, 'hunter2')).toEqual({ PATH: 'C:\\bin', NITRO_PS_PFX: 'a.pfx', NITRO_WINDOWS_CERT_PASSWORD: 'hunter2' })
  })
})

describe('certificate scripts', () => {
  const scripts = [testCertificateScript(), pfxInspectScript(), pfxImportScript(), storeCertificateScript(), certificateRemovalScript()]

  test('take paths, publishers and thumbprints from the environment, never inside their text', () => {
    // PowerShell takes ‘ ’ ‚ ‛ as quotes too, so a value written into a script could end its string.
    expect(testCertificateScript()).toContain('$subject = $env:NITRO_PS_PUBLISHER')
    expect(testCertificateScript()).toContain('-FilePath $env:NITRO_PS_CER')
    expect(pfxInspectScript()).toContain('$certs.Import($env:NITRO_PS_PFX,')
    expect(pfxImportScript()).toContain('$certs.Import($env:NITRO_PS_PFX,')
    expect(storeCertificateScript()).toContain("('Cert:\\CurrentUser\\My\\' + $env:NITRO_PS_THUMBPRINT)")
    expect(certificateRemovalScript()).toContain('$env:NITRO_PS_THUMBPRINTS -split')
    expect(scriptEnvironment({}, { PUBLISHER: 'CN=O’Brien‘s ‚Lab‛' })).toEqual({ NITRO_PS_PUBLISHER: 'CN=O’Brien‘s ‚Lab‛' })
  })

  test('compare subjects as distinguished names, case and all', () => {
    for (const script of [testCertificateScript(), pfxInspectScript(), storeCertificateScript()]) {
      expect(script).toContain('X500DistinguishedName')
      expect(script).toContain('-ceq')
      expect(script).not.toMatch(/Decode\([^)]*\)\)? -eq /)
    }
  })

  test('read a .pfx before the build without importing anything', () => {
    expect(pfxInspectScript()).toContain('EphemeralKeySet')
    expect(pfxInspectScript()).not.toContain('Import-PfxCertificate')
    // A public-only copy in the store does not count as having the certificate: its public part is kept to put back.
    expect(pfxInspectScript()).toContain('hasKey = ($null -ne $existing -and $existing.HasPrivateKey)')
    expect(pfxInspectScript()).toContain('[Convert]::ToBase64String($existing.RawData)')
  })

  test('store the signing certificate, its key not exportable, and the intermediates named, without passing the password to a logged cmdlet', () => {
    expect(pfxImportScript()).toContain('$env:NITRO_WINDOWS_CERT_PASSWORD')
    // Import-PfxCertificate files a .pfx's other certificates itself, where the removal would not know to look.
    for (const script of scripts) expect(script).not.toContain('Import-PfxCertificate')
    expect(pfxImportScript()).toContain("'PersistKeySet, UserKeySet'")
    expect(pfxImportScript()).not.toMatch(/PersistKeySet[^']*Exportable/)
    expect(pfxImportScript()).toContain('$store.Add($persisted)')
    expect(pfxImportScript()).toContain("X509Store]::new('CA', [System.Security.Cryptography.X509Certificates.StoreLocation]::CurrentUser)")
    expect(pfxImportScript()).toContain('$env:NITRO_PS_INTERMEDIATES')
    // Never a self-signed root: adding one to CurrentUser\Root asks the user.
    expect(pfxImportScript()).toContain('-ne [Convert]::ToBase64String($_.IssuerName.RawData)')
    expect(pfxImportScript()).not.toContain("'Root'")
    for (const script of scripts) expect(script).not.toContain('ConvertTo-SecureString')
  })

  test('mention the password, and what it protects, only on the lines that read it and pass it to .NET methods', () => {
    // A cmdlet's parameter values (New-Object's -ArgumentList included) go to the PowerShell logs, and anything printed
    // to the output; so does a copy in another variable. A method call's arguments do not.
    const X = 'System.Security.Cryptography.X509Certificates'
    const read = (flags: string) => `try { $certs.Import($env:NITRO_PS_PFX, $plain, [${X}.X509KeyStorageFlags]'${flags}') } catch { throw ('Could not open it (is NITRO_WINDOWS_CERT_PASSWORD its password?): ' + $(if ($null -ne $_.Exception.InnerException) { $_.Exception.InnerException.Message } else { $_.Exception.Message })) }`
    const allowed = new Set([
      '$plain = $env:NITRO_WINDOWS_CERT_PASSWORD',
      '$env:NITRO_WINDOWS_CERT_PASSWORD = $null',
      "if ($null -eq $plain) { $plain = '' }",
      read('EphemeralKeySet'),
      read('EphemeralKeySet, Exportable'),
      `$alone = $signer.Export([${X}.X509ContentType]::Pkcs12, $plain)`,
      `$persisted = [${X}.X509Certificate2]::new($alone, $plain, [${X}.X509KeyStorageFlags]'PersistKeySet, UserKeySet')`,
    ])
    const mentions = /plain|alone|CERT_PASSWORD/i
    const unlisted = (script: string) => script.split('\n').filter((line) => mentions.test(line) && !allowed.has(line.trim()))
    for (const script of scripts.map(wrappedScript)) {
      expect(unlisted(script)).toEqual([])
      expect(script).not.toMatch(/new-object/i)
    }
    for (const leak of ['$plain', 'echo $plain', '[Console]::WriteLine($plain)', '$z = $plain', '$x = new-object Foo($PLAIN)', 'Write-Output $env:nitro_windows_cert_password']) {
      expect(unlisted(`${pfxImportScript()}\n${leak}`)).toEqual([leak])
    }
    expect(pfxImportScript()).toContain(`$persisted = [${X}.X509Certificate2]::new($alone, $plain,`)
  })

  test('take the password out of the environment before anything could start a child process, which would inherit it', () => {
    // Add-Type runs the C# compiler (csc.exe) as a child; no script uses it.
    for (const script of scripts) expect(script).not.toMatch(/add-type/i)
    for (const script of [pfxInspectScript(), pfxImportScript()]) {
      const lines = wrappedScript(script).split('\n')
      const readAt = lines.findIndex((line) => line.includes('NITRO_WINDOWS_CERT_PASSWORD'))
      expect(lines[readAt]).toBe('$plain = $env:NITRO_WINDOWS_CERT_PASSWORD')
      expect(lines[readAt + 1]).toBe('$env:NITRO_WINDOWS_CERT_PASSWORD = $null')
      // Before it: assignments and .NET calls only, no command (Verb-Noun), call operator or executable.
      for (const line of lines.slice(0, readAt)) expect(line.replace(/'[^']*'/g, "''")).not.toMatch(/\b[A-Za-z]+-[A-Za-z]+\b|&|\.exe\b/)
    }
  })

  test('delete a stored key whose certificate did not go into the store', () => {
    const script = pfxImportScript()
    expect(script).toContain('try { $store.Add($persisted); $added = $true } finally { $store.Close() }')
    expect(script).toContain('if (-not $added) {')
    expect(script).toContain('$key.Key.Delete()')
    expect(script).toContain('$key.PersistKeyInCsp = $false; $key.Dispose()')
  })

  test('remove imported certificates with their keys and the store\'s record of the key, and put public-only copies back', () => {
    expect(certificateRemovalScript()).toContain('Remove-Item -LiteralPath $cert.PSPath -DeleteKey')
    expect(certificateRemovalScript()).toContain('& $deleteKeyId $id')
    // crypt32 through Reflection.Emit, not Add-Type: that runs the C# compiler, which a stray LIB folder breaks.
    expect(certificateRemovalScript()).toContain("DefinePInvokeMethod('CryptSetKeyIdentifierProperty', 'crypt32.dll'")
    expect(certificateRemovalScript()).toContain("try { Remove-Item -LiteralPath $intermediate.PSPath } catch { $failures += ")
    // An intermediate that will not go fails the removal, so its record stays for the next run.
    expect(certificateRemovalScript()).toContain("if ($failures.Count -gt 0) { throw ")
    expect(certificateRemovalScript()).not.toMatch(/Remove-Item[^\n]*SilentlyContinue/)
    expect(certificateRemovalScript()).toContain('$store.Add(')
  })

  test('print UTF-8 and report a failure by its message', () => {
    expect(wrappedScript('Write-Output 1')).toContain('[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)')
    expect(wrappedScript('Write-Output 1')).toContain('[Console]::Error.WriteLine($_.Exception.Message)')
  })
})

describe('inspection', () => {
  test('read the JSON the inspection prints, a one-certificate chain and non-ASCII subjects included', () => {
    const stored = { present: false, hasKey: false, publicPart: null }
    const output = `noise\n${JSON.stringify({ thumbprint: SIGNER.toLowerCase(), subject: 'CN=Fabrikam GmbH, L=München, C=DE', matchesPublisher: true, stored: stored, chain: { thumbprint: INTERMEDIATE.toLowerCase(), present: false } })}`
    expect(parseInspection(output, 'x')).toEqual({
      thumbprint: SIGNER,
      subject: 'CN=Fabrikam GmbH, L=München, C=DE',
      matchesPublisher: true,
      stored: stored,
      chain: [{ thumbprint: INTERMEDIATE, present: false }],
    })
    expect(parseInspection(JSON.stringify({ thumbprint: SIGNER, subject: 'CN=A', matchesPublisher: false }), 'x')).toEqual({ thumbprint: SIGNER, subject: 'CN=A', matchesPublisher: false, chain: [] })
    expect(() => parseInspection('{"thumbprint":"nope"}', 'Could not read a.pfx')).toThrow('Could not read a.pfx: unexpected output')
    expect(() => parseInspection(JSON.stringify({ thumbprint: SIGNER, subject: 'CN=A', matchesPublisher: true, chain: [{ thumbprint: 'x', present: true }] }), 'x')).toThrow('unexpected output')
  })

  const signer = (stored: Partial<StoreEntry>, intermediatePresent = false) => ({
    thumbprint: SIGNER,
    pfx: { path: 'a.pfx', stored: { present: false, hasKey: false, publicPart: null, ...stored }, chain: [{ thumbprint: INTERMEDIATE, present: intermediatePresent }] },
  })

  test('import nothing when the stores already have the signing certificate with its key and the chain, and keep them', () => {
    expect(plannedImport(signer({ present: true, hasKey: true }, true))).toBeUndefined()
    expect(plannedImport({ thumbprint: SIGNER })).toBeUndefined()
  })

  test('import the signing certificate and the intermediates the stores lack, to remove afterwards', () => {
    expect(plannedImport(signer({}))).toEqual({ thumbprints: [SIGNER], intermediates: [INTERMEDIATE], publicParts: [] })
    expect(plannedImport(signer({}, true))).toEqual({ thumbprints: [SIGNER], intermediates: [], publicParts: [] })
    // A signing certificate there with its key already stays as it is; only the missing chain comes and goes.
    expect(plannedImport(signer({ present: true, hasKey: true }))).toEqual({ thumbprints: [], intermediates: [INTERMEDIATE], publicParts: [] })
  })

  test('import over a public-only copy of the signing certificate, and put that copy back afterwards', () => {
    expect(plannedImport(signer({ present: true, publicPart: 'MIIB' }, true))).toEqual({ thumbprints: [SIGNER], intermediates: [], publicParts: ['MIIB'] })
  })
})

describe('import record', () => {
  test('live in the per-user nitro-ui-windows folder', () => {
    expect(importRecordPath({ LOCALAPPDATA: 'C:\\Users\\someone\\AppData\\Local' })).toBe(join('C:\\Users\\someone\\AppData\\Local', 'nitro-ui-windows', 'imported-certificates.json'))
  })

  test('keep only well-formed thumbprints and public parts', () => {
    expect(parseImportRecord(undefined)).toEqual([])
    expect(parseImportRecord('{')).toEqual([])
    expect(parseImportRecord(JSON.stringify({ imports: [{ thumbprints: [SIGNER.toLowerCase(), "x'; Remove-Item C:\\"], intermediates: [INTERMEDIATE, 'nope'], publicParts: ['MIIB', 'not base64!'] }, { thumbprints: [] }] }))).toEqual([
      { thumbprints: [SIGNER], intermediates: [INTERMEDIATE], publicParts: ['MIIB'] },
    ])
    // A record written before intermediates were recorded.
    expect(parseImportRecord(JSON.stringify({ imports: [{ thumbprints: [SIGNER], publicParts: [] }] }))).toEqual([{ thumbprints: [SIGNER], intermediates: [], publicParts: [] }])
    expect(parseImportRecord(JSON.stringify({ imports: [{ pid: 42, thumbprints: [SIGNER] }, { pid: 'x', thumbprints: [SIGNER] }, { pid: -1, thumbprints: [SIGNER] }] }))).toEqual([
      { pid: 42, thumbprints: [SIGNER], intermediates: [], publicParts: [] },
      { thumbprints: [SIGNER], intermediates: [], publicParts: [] },
      { thumbprints: [SIGNER], intermediates: [], publicParts: [] },
    ])
  })

  test('keep the start time of the process that wrote an entry', () => {
    expect(parseImportRecord(JSON.stringify({ imports: [{ pid: 42, started: 1_700_000_000_000, thumbprints: [SIGNER] }, { started: 5, thumbprints: [SIGNER] }, { pid: 7, started: 'x', thumbprints: [SIGNER] }] }))).toEqual([
      { pid: 42, started: 1_700_000_000_000, thumbprints: [SIGNER], intermediates: [], publicParts: [] },
      { thumbprints: [SIGNER], intermediates: [], publicParts: [] },
      { pid: 7, thumbprints: [SIGNER], intermediates: [], publicParts: [] },
    ])
  })

  test('take an entry for a running package only if its process started when the entry says (process IDs are reused)', () => {
    const entry = { pid: 7, started: 1_000_000, thumbprints: [SIGNER], intermediates: [], publicParts: [] }
    expect(ownerRunning(entry, new Map([[7, 1_000_400]]))).toBe(true)
    expect(ownerRunning(entry, new Map([[7, 1_090_000]]))).toBe(false)
    expect(ownerRunning(entry, new Map())).toBe(false)
    expect(ownerRunning({ ...entry, pid: undefined }, new Map([[7, 1_000_000]]))).toBe(false)
    // Written by an earlier version, without a start time: by the ID alone, and never this process's own.
    const { started: _, ...legacy } = entry
    expect(ownerRunning(legacy, new Map([[7, 5]]), 9)).toBe(true)
    expect(ownerRunning(legacy, new Map([[7, 5]]), 7)).toBe(false)
  })

  test('remove what ended runs left, but never a certificate that a running package names, nor put its public copy back', () => {
    expect(certificateThumbprint('YWJj')).toBe('A9993E364706816ABA3E25717850C26C9CD0D89D')
    const partA = Buffer.from('certificate A').toString('base64')
    const partC = Buffer.from('certificate C').toString('base64')
    const [a, c] = [certificateThumbprint(partA), certificateThumbprint(partC)]
    const live = { pid: 1, started: 10, thumbprints: [a], intermediates: [INTERMEDIATE], publicParts: [] }
    const dead = { pid: 2, started: 20, thumbprints: [a, c], intermediates: [INTERMEDIATE, SIGNER], publicParts: [partA, partC] }
    const gone = { pid: 3, thumbprints: [c], intermediates: [], publicParts: [] }
    expect(planLeftovers([live, dead, gone], (entry) => entry === live)).toEqual([
      { entry: live, running: true },
      {
        entry: dead,
  // Windows has no permission bits to make a file unreadable with.
  test.skipIf(process.platform === 'win32')('is not taken for empty when it cannot be read', async () => {
    const folder = mkdtempSync(join(tmpdir(), 'nitro-signing-'))
    try {
      const record = join(folder, 'imported-certificates.json')
      expect(await removeLeftoverImports(folder, record)).toEqual({ removed: [], running: [] })
      writeFileSync(record, JSON.stringify({ imports: [] }), { mode: 0o200 })
      await expect(removeLeftoverImports(folder, record)).rejects.toThrow('EACCES')
    } finally {
      rmSync(folder, { recursive: true, force: true })
    }
  })

        running: false,
        remove: { thumbprints: [c], intermediates: [SIGNER], publicParts: [partC] },
        keep: { pid: 2, started: 20, thumbprints: [a], intermediates: [INTERMEDIATE], publicParts: [partA] },
      },
      { entry: gone, running: false, remove: { thumbprints: [c], intermediates: [], publicParts: [] } },
    ])
  })

  test('touch neither the store nor the record when there is nothing to import', async () => {
    const folder = mkdtempSync(join(tmpdir(), 'nitro-signing-'))
    try {
      const record = join(folder, 'imported-certificates.json')
      const present = { thumbprint: SIGNER, subject: 'CN=A', matchesPublisher: true, description: 'a.pfx', pfx: { path: 'a.pfx', stored: { present: true, hasKey: true, publicPart: null }, chain: [{ thumbprint: INTERMEDIATE, present: true }] } }
      expect(await withSigner(present, folder, async (thumbprint) => `signed with ${thumbprint}`, record)).toBe(`signed with ${SIGNER}`)
      const store = { thumbprint: SIGNER, subject: 'CN=A', matchesPublisher: true, description: 'certificate' }
      await expect(withSigner(store, folder, async () => { throw new Error('signtool failed') }, record)).rejects.toThrow('signtool failed')
      expect(existsSync(record)).toBe(false)
    } finally {
      rmSync(folder, { recursive: true, force: true })
    }
  })
})
