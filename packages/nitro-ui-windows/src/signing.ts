import { displayPath } from '#tooling/files'
import { runCapture } from '#tooling/run'

/** How to sign: a .pfx file (its password in NITRO_WINDOWS_CERT_PASSWORD), a certificate in the user's store, or a test certificate. */
export type Signing = { kind: 'pfx'; path: string } | { kind: 'thumbprint'; thumbprint: string } | { kind: 'test' }

export const CERT_PASSWORD_VARIABLE = 'NITRO_WINDOWS_CERT_PASSWORD'

export function parseSigning(options: { cert?: string; certThumbprint?: string; testCert?: boolean }): Signing | undefined {
  const given = [options.cert !== undefined, options.certThumbprint !== undefined, options.testCert === true].filter(Boolean).length
  if (given > 1) throw new Error('Pass one of --cert, --cert-thumbprint or --test-cert.')
  if (options.cert !== undefined) return { kind: 'pfx', path: options.cert }
  if (options.certThumbprint !== undefined) {
    const thumbprint = options.certThumbprint.replace(/\s/g, '').toUpperCase()
    if (/^[0-9A-F]{40}$/.test(thumbprint) === false) {
      throw new Error(`Invalid --cert-thumbprint "${options.certThumbprint}". Expected the certificate's 40-digit SHA-1 thumbprint.`)
    }
    return { kind: 'thumbprint', thumbprint: thumbprint }
  }
  if (options.testCert === true) return { kind: 'test' }
  return undefined
}

/**
 * The `signtool sign` command for one file, by the thumbprint of a certificate in the current user's store. A .pfx is
 * imported there first, so its password never appears on a command line (`/p`), which process listings and audit logs show.
 */
export function signCommand(options: { signtool: string; file: string; thumbprint: string; timestampUrl?: string }): string[] {
  const command = [options.signtool, 'sign', '/fd', 'SHA256', '/s', 'My', '/sha1', options.thumbprint]
  if (options.timestampUrl !== undefined) command.push('/tr', options.timestampUrl, '/td', 'SHA256')
  command.push(options.file)
  return command
}

export const TEST_CERT_FRIENDLY_NAME = 'nitro-ui-windows test certificate'

export function powershellString(value: string): string {
  return `'${value.replace(/'/g, "''")}'`
}

const X509 = 'System.Security.Cryptography.X509Certificates'

/**
 * A distinguished name in one canonical form, so `CN=A,O=B`, `CN=A, O=B` and a certificate's own subject compare equal:
 * PowerShell for `$normal` (a script block) that encodes and decodes a name the way Windows formats subjects.
 */
const NORMAL_NAME = `$normal = { param($name) (New-Object ${X509}.X500DistinguishedName($name)).Decode([${X509}.X500DistinguishedNameFlags]::None) }`

/**
 * PowerShell that prints the thumbprint of a test code-signing certificate for `publisher` in the current user's store,
 * creating one (self-signed, valid for a year) when none is there, and exports its public part to `cerPath`. The
 * subject is compared as a distinguished name, not as text.
 */
export function testCertificateScript(publisher: string, cerPath: string): string {
  return [
    "$ErrorActionPreference = 'Stop'",
    NORMAL_NAME,
    `$subject = ${powershellString(publisher)}`,
    '$wanted = & $normal $subject',
    `$cert = Get-ChildItem Cert:\\CurrentUser\\My | Where-Object { $_.SubjectName.Decode([${X509}.X500DistinguishedNameFlags]::None) -eq $wanted -and $_.FriendlyName -eq ${powershellString(TEST_CERT_FRIENDLY_NAME)} -and $_.NotAfter -gt (Get-Date).AddDays(1) -and $_.HasPrivateKey } | Select-Object -First 1`,
    'if ($null -eq $cert) {',
    `  $cert = New-SelfSignedCertificate -Type Custom -Subject $subject -KeyUsage DigitalSignature -FriendlyName ${powershellString(TEST_CERT_FRIENDLY_NAME)} -CertStoreLocation Cert:\\CurrentUser\\My -NotAfter (Get-Date).AddYears(1) -TextExtension @('2.5.29.37={text}1.3.6.1.5.5.7.3.3', '2.5.29.19={text}')`,
    // New-SelfSignedCertificate also puts a copy in the intermediate authorities store, which signing does not use.
    "  Remove-Item -LiteralPath (Join-Path 'Cert:\\CurrentUser\\CA' $cert.Thumbprint) -ErrorAction SilentlyContinue",
    '}',
    `Export-Certificate -Cert $cert -FilePath ${powershellString(cerPath)} -Type CERT | Out-Null`,
    'Write-Output $cert.Thumbprint',
  ].join('\n')
}

/**
 * PowerShell that imports a .pfx into the current user's store, its key not exportable, and prints as JSON the signing
 * certificate's thumbprint and subject (as Windows shows it), whether it matches `publisher`, and the thumbprints the import
 * added (to remove afterwards). The password comes from NITRO_WINDOWS_CERT_PASSWORD in its environment, never from its
 * command line. A certificate already in the store is used as it is and not removed afterwards.
 */
export function pfxImportScript(pfxPath: string, publisher: string): string {
  return [
    "$ErrorActionPreference = 'Stop'",
    NORMAL_NAME,
    `$path = ${powershellString(pfxPath)}`,
    `$plain = $env:${CERT_PASSWORD_VARIABLE}`,
    "if ($null -eq $plain) { $plain = '' }",
    // Read without keeping the key anywhere (EphemeralKeySet), to learn the thumbprints before importing.
    `$certs = New-Object ${X509}.X509Certificate2Collection`,
    `try { $certs.Import($path, $plain, [${X509}.X509KeyStorageFlags]::EphemeralKeySet) } catch { throw ('Could not open it (is ${CERT_PASSWORD_VARIABLE} its password?): ' + $(if ($null -ne $_.Exception.InnerException) { $_.Exception.InnerException.Message } else { $_.Exception.Message })) }`,
    '$signer = @($certs | Where-Object { $_.HasPrivateKey })[0]',
    "if ($null -eq $signer) { throw 'The .pfx has no certificate with a private key.' }",
    "$present = @($certs | Where-Object { Test-Path -LiteralPath ('Cert:\\CurrentUser\\My\\' + $_.Thumbprint) } | ForEach-Object { $_.Thumbprint })",
    '$added = @()',
    'if ($present -notcontains $signer.Thumbprint) {',
    "  $password = if ($plain -eq '') { New-Object System.Security.SecureString } else { ConvertTo-SecureString -String $plain -AsPlainText -Force }",
    '  Import-PfxCertificate -FilePath $path -CertStoreLocation Cert:\\CurrentUser\\My -Password $password | Out-Null',
    '  $added = @($certs | Where-Object { $present -notcontains $_.Thumbprint } | ForEach-Object { $_.Thumbprint })',
    '}',
    `$same = ($signer.SubjectName.Decode([${X509}.X500DistinguishedNameFlags]::None) -eq (& $normal ${powershellString(publisher)}))`,
    '[pscustomobject]@{ thumbprint = $signer.Thumbprint; subject = $signer.Subject; matchesPublisher = $same; added = $added } | ConvertTo-Json -Compress',
  ].join('\n')
}

/** PowerShell that prints as JSON the subject of a certificate in the current user's store and whether it matches `publisher`. */
export function storeCertificateScript(thumbprint: string, publisher: string): string {
  return [
    "$ErrorActionPreference = 'Stop'",
    NORMAL_NAME,
    `$cert = Get-Item -LiteralPath ${powershellString(`Cert:\\CurrentUser\\My\\${thumbprint}`)} -ErrorAction SilentlyContinue`,
    "if ($null -eq $cert) { throw 'No certificate with that thumbprint in Cert:\\CurrentUser\\My.' }",
    "if (-not $cert.HasPrivateKey) { throw 'The certificate in Cert:\\CurrentUser\\My has no private key to sign with.' }",
    `$same = ($cert.SubjectName.Decode([${X509}.X500DistinguishedNameFlags]::None) -eq (& $normal ${powershellString(publisher)}))`,
    '[pscustomobject]@{ thumbprint = $cert.Thumbprint; subject = $cert.Subject; matchesPublisher = $same; added = @() } | ConvertTo-Json -Compress',
  ].join('\n')
}

/** PowerShell that removes certificates from the current user's store by thumbprint, with their private keys. */
export function certificateRemovalScript(thumbprints: readonly string[]): string {
  return [
    "$ErrorActionPreference = 'Stop'",
    `foreach ($thumbprint in @(${thumbprints.map(powershellString).join(', ')})) {`,
    "  $cert = Get-Item -LiteralPath ('Cert:\\CurrentUser\\My\\' + $thumbprint) -ErrorAction SilentlyContinue",
    '  if ($null -eq $cert) { continue }',
    '  if ($cert.HasPrivateKey) { Remove-Item -LiteralPath $cert.PSPath -DeleteKey } else { Remove-Item -LiteralPath $cert.PSPath }',
    '}',
  ].join('\n')
}

export interface Signer {
  thumbprint: string
  subject: string
  matchesPublisher: boolean
  /** Thumbprints this run put in the store, removed (with their keys) by `release`. */
  added: string[]
  /** What `package` prints about the signature. */
  description: string
  /** The test certificate's exported public part. */
  cerPath?: string
}

/** Runs a script with Windows PowerShell; a failure reports the error's message alone, not PowerShell's error record. */
async function powershell(script: string, cwd: string, what: string): Promise<string> {
  const wrapped = `try {\n${script}\n} catch {\n  [Console]::Error.WriteLine($_.Exception.Message)\n  exit 1\n}`
  const result = await runCapture(['powershell.exe', '-NoProfile', '-NonInteractive', '-Command', wrapped], { cwd: cwd })
  if (result.exitCode !== 0) throw new Error(`${what}: ${`${result.stderr}\n${result.stdout}`.trim()}`)
  return result.stdout.trim()
}

function parseSigner(output: string, what: string): Omit<Signer, 'description'> {
  try {
    const parsed = JSON.parse(output.split(/\r?\n/).pop() ?? '') as { thumbprint: string; subject: string; matchesPublisher: boolean; added: string[] | string | null }
    const added = parsed.added === null ? [] : Array.isArray(parsed.added) ? parsed.added : [parsed.added]
    return { thumbprint: parsed.thumbprint.toUpperCase(), subject: parsed.subject, matchesPublisher: parsed.matchesPublisher, added: added }
  } catch {
    throw new Error(`${what}: unexpected output:\n${output}`)
  }
}

/**
 * The certificate to sign with, in the current user's store: a .pfx imported for this run, a store certificate checked
 * for its key, or the test certificate (created when missing). Call `releaseSigner` when done, also on failure.
 */
export async function prepareSigner(signing: Signing, options: { publisher: string; cerPath: string; cwd: string }): Promise<Signer> {
  if (signing.kind === 'test') {
    const output = await powershell(testCertificateScript(options.publisher, options.cerPath), options.cwd, 'Could not create the test certificate')
    const thumbprint = (output.split(/\r?\n/).pop() ?? '').trim().toUpperCase()
    if (/^[0-9A-F]{40}$/.test(thumbprint) === false) throw new Error(`Could not create the test certificate:\n${output}`)
    return { thumbprint: thumbprint, subject: options.publisher, matchesPublisher: true, added: [], cerPath: options.cerPath, description: `test certificate ${thumbprint}` }
  }
  if (signing.kind === 'pfx') {
    const what = `Could not import ${displayPath(signing.path)}`
    const signer = parseSigner(await powershell(pfxImportScript(signing.path, options.publisher), options.cwd, what), what)
    return { ...signer, description: `${displayPath(signing.path)} (certificate ${signer.thumbprint})` }
  }
  const what = `Could not use certificate ${signing.thumbprint}`
  const signer = parseSigner(await powershell(storeCertificateScript(signing.thumbprint, options.publisher), options.cwd, what), what)
  return { ...signer, description: `certificate ${signer.thumbprint}` }
}

/** Removes what `prepareSigner` imported, private keys included. */
export async function releaseSigner(signer: Signer, cwd: string): Promise<void> {
  if (signer.added.length === 0) return
  await powershell(certificateRemovalScript(signer.added), cwd, `Could not remove the imported certificates ${signer.added.join(', ')} from Cert:\\CurrentUser\\My`)
}
