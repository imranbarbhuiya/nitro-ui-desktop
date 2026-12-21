import { describe, expect, test } from 'bun:test'
import { certificateRemovalScript, parseSigning, pfxImportScript, signCommand, storeCertificateScript, testCertificateScript } from '../src/signing'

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

describe('certificate scripts', () => {
  test('reuse or create a code-signing test certificate, comparing the subject as a distinguished name', () => {
    const script = testCertificateScript("CN=O'Brien", 'C:\\out\\app.cer')
    expect(script).toContain("$subject = 'CN=O''Brien'")
    expect(script).toContain('X500DistinguishedName')
    expect(script).toContain('$_.SubjectName.Decode(')
    expect(script).not.toContain('$_.Subject -eq')
    expect(script).toContain('1.3.6.1.5.5.7.3.3')
    expect(script).toContain("Join-Path 'Cert:\\CurrentUser\\CA' $cert.Thumbprint")
    expect(script).toContain("-FilePath 'C:\\out\\app.cer'")
  })

  test('import a .pfx with its password from the environment, its key not exportable, and report what it added', () => {
    const script = pfxImportScript("C:\\certs\\o'k.pfx", 'CN="Contoso, Ltd.", C=US')
    expect(script).toContain("$path = 'C:\\certs\\o''k.pfx'")
    expect(script).toContain('$env:NITRO_WINDOWS_CERT_PASSWORD')
    expect(script).toContain('Import-PfxCertificate -FilePath $path -CertStoreLocation Cert:\\CurrentUser\\My -Password $password')
    expect(script).not.toContain('-Exportable')
    expect(script).toContain('EphemeralKeySet')
    expect(script).toContain('added = $added')
    expect(script).toContain('matchesPublisher')
    expect(script).toContain("'CN=\"Contoso, Ltd.\", C=US'")
  })

  test('check a store certificate has a private key', () => {
    expect(storeCertificateScript('AB', 'CN=A')).toContain("'Cert:\\CurrentUser\\My\\AB'")
    expect(storeCertificateScript('AB', 'CN=A')).toContain('HasPrivateKey')
  })

  test('remove imported certificates with their private keys', () => {
    const script = certificateRemovalScript(['AB', 'CD'])
    expect(script).toContain("@('AB', 'CD')")
    expect(script).toContain('Remove-Item -LiteralPath $cert.PSPath -DeleteKey')
  })
})
