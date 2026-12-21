import { describe, expect, test } from 'bun:test'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  certificateRemovalScript,
  importRecordPath,
  leftoverImports,
  parseImportRecord,
  parseInspection,
  parseSigning,
  pfxImportScript,
  pfxInspectScript,
  plannedImport,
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

  test('pass the password, and what it protects, to .NET methods only, never to a cmdlet that module logging records', () => {
    // A cmdlet's parameter values (New-Object's -ArgumentList included) go to the PowerShell logs; a method call's do not.
    const secret = /\$plain\b|\$alone\b|NITRO_WINDOWS_CERT_PASSWORD/
    const cmdlet = /\b[A-Z][a-z]+-[A-Z][A-Za-z]+\b/
    for (const script of scripts) {
      expect(script).not.toContain('New-Object')
      for (const line of script.split('\n').filter((line) => secret.test(line))) {
        // The error message names the variable, not a cmdlet; what is left is code.
        const code = line.replace(/'[^']*'/g, "''")
        expect({ line: line, cmdlet: cmdlet.exec(code)?.[0], piped: code.includes('|') }).toEqual({ line: line, cmdlet: undefined, piped: false })
      }
    }
    expect(wrappedScript('Write-Output 1')).not.toContain('New-Object')
  })

  test('finish the import on a console signal, and delete a stored key whose certificate did not go into the store', () => {
    const script = pfxImportScript()
    expect(script.indexOf('[NitroUiWindows.ConsoleGuard]::Hold()')).toBeLessThan(script.indexOf('PersistKeySet'))
    expect(script.trimEnd().endsWith('[NitroUiWindows.ConsoleGuard]::Done()')).toBe(true)
    expect(script).toContain('try { $store.Add($persisted); $added = $true } finally { $store.Close() }')
    expect(script).toContain('if (-not $added) {')
    expect(script).toContain('$key.Key.Delete()')
    expect(script).toContain('$key.PersistKeyInCsp = $false; $key.Dispose()')
    expect(script.split('-MemberDefinition ')[1]?.split('\n')[0]?.slice(1, -1)).not.toContain("'")
  })

  test('remove imported certificates with their keys and the store\'s record of the key, and put public-only copies back', () => {
    expect(certificateRemovalScript()).toContain('Remove-Item -LiteralPath $cert.PSPath -DeleteKey')
    expect(certificateRemovalScript()).toContain('[NitroUiWindows.KeyIdentifier]::Delete($id)')
    expect(certificateRemovalScript()).toContain("try { Remove-Item -LiteralPath $intermediate.PSPath } catch { $failures += ")
    // An intermediate that will not go fails the removal, so its record stays for the next run.
    expect(certificateRemovalScript()).toContain("if ($failures.Count -gt 0) { throw ")
    expect(certificateRemovalScript()).not.toMatch(/Remove-Item[^\n]*SilentlyContinue/)
    expect(certificateRemovalScript()).toContain('$store.Add(')
    // The C# sits in a single-quoted PowerShell string.
    expect(certificateRemovalScript().split('-MemberDefinition ')[1]?.split('\n')[0]?.slice(1, -1)).not.toContain("'")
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

  test('leave the entries of a package that is still running, for it to remove', () => {
    const entry = (pid?: number) => ({ ...(pid === undefined ? {} : { pid: pid }), thumbprints: [SIGNER], intermediates: [], publicParts: [] })
    const running = (pid: number) => pid === 7
    expect(leftoverImports([entry(7), entry(8), entry(), entry(9)], running, 9)).toEqual([entry(8), entry(), entry(9)])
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
