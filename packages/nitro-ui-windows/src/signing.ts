import { createHash } from 'node:crypto'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { displayPath, isMissingFile } from '#tooling/files'
import { processStartTime } from './windowsProcess'

/** How to sign: a .pfx file (its password in NITRO_WINDOWS_CERT_PASSWORD), a certificate in the user's store, or a test certificate. */
export type Signing = { kind: 'pfx'; path: string } | { kind: 'thumbprint'; thumbprint: string } | { kind: 'test' }

export const CERT_PASSWORD_VARIABLE = 'NITRO_WINDOWS_CERT_PASSWORD'

/** `environment` without the signing certificate's password (whatever the case of its name), for every child process but the import. */
export function withoutCertPassword(environment: Record<string, string | undefined>): Record<string, string> {
  const kept: Record<string, string> = {}
  for (const [name, value] of Object.entries(environment)) {
    if (value !== undefined && name.toUpperCase() !== CERT_PASSWORD_VARIABLE) kept[name] = value
  }
  return kept
}

/**
 * Takes the certificate password out of this process's environment, so no child the build starts (bundler plugins,
 * CMake, compilers) inherits it, and returns it for the one PowerShell that imports the .pfx.
 */
export function takeCertPassword(environment: Record<string, string | undefined> = process.env): string | undefined {
  let password: string | undefined
  for (const name of Object.keys(environment)) {
    if (name.toUpperCase() !== CERT_PASSWORD_VARIABLE) continue
    password ??= environment[name]
    delete environment[name]
  }
  return password
}

export function parseSigning(options: { cert?: string; certThumbprint?: string; testCert?: boolean }): Signing | undefined {
  const given = [options.cert !== undefined, options.certThumbprint !== undefined, options.testCert === true].filter(Boolean).length
  if (given > 1) throw new Error('Pass one of --cert, --cert-thumbprint or --test-cert.')
  if (options.cert !== undefined) return { kind: 'pfx', path: options.cert }
  if (options.certThumbprint !== undefined) {
    const thumbprint = normalizedThumbprint(options.certThumbprint)
    if (thumbprint === undefined) {
      throw new Error(`Invalid --cert-thumbprint "${options.certThumbprint}". Expected the certificate's 40-digit SHA-1 thumbprint.`)
    }
    return { kind: 'thumbprint', thumbprint: thumbprint }
  }
  if (options.testCert === true) return { kind: 'test' }
  return undefined
}

function normalizedThumbprint(value: string): string | undefined {
  const thumbprint = value.replace(/\s/g, '').toUpperCase()
  return /^[0-9A-F]{40}$/.test(thumbprint) ? thumbprint : undefined
}

/**
 * The `signtool sign` command for one file, by the thumbprint of a certificate in the current user's store. A .pfx is
 * imported there first, so its password never appears on a command line (`/p`), which process listings and audit logs
 * show. signtool puts the certificate's chain in the signature as it finds it in the stores (a .pfx's intermediates are
 * in `CurrentUser\CA` meanwhile); `/ac` would not carry an intermediate that does not lead to a Microsoft root.
 */
export function signCommand(options: { signtool: string; file: string; thumbprint: string; timestampUrl?: string }): string[] {
  const command = [options.signtool, 'sign', '/fd', 'SHA256', '/s', 'My', '/sha1', options.thumbprint]
  if (options.timestampUrl !== undefined) command.push('/tr', options.timestampUrl, '/td', 'SHA256')
  command.push(options.file)
  return command
}

export const TEST_CERT_FRIENDLY_NAME = 'nitro-ui-windows test certificate'

const X509 = 'System.Security.Cryptography.X509Certificates'
const DECODE = `Decode([${X509}.X500DistinguishedNameFlags]::None)`

/**
 * Values reach the scripts below through environment variables (`$env:NITRO_PS_<NAME>`), never inside their text:
 * PowerShell takes several characters as quotes (`'`, `‘`, `’`, `‚`, `‛`), and a path or a publisher may hold any.
 */
export function scriptVariable(name: string): string {
  return `$env:NITRO_PS_${name}`
}

/**
 * A distinguished name in one canonical form, so `CN=A,O=B`, `CN=A, O=B` and a certificate's own subject compare equal
 * (with `-ceq`: an MSIX publisher must match its certificate's subject case and all). PowerShell for `$normal`.
 */
const NORMAL_NAME = `$normal = { param($name) ([${X509}.X500DistinguishedName]::new($name)).${DECODE} }`

/**
 * PowerShell that prints the thumbprint of a test code-signing certificate for the publisher (`PUBLISHER`) in the
 * current user's store, creating one (self-signed, valid for a year) when none is there, and exports its public part
 * to `CER`. The subject is compared as a distinguished name, not as text.
 */
export function testCertificateScript(): string {
  return [
    NORMAL_NAME,
    `$subject = ${scriptVariable('PUBLISHER')}`,
    '$wanted = & $normal $subject',
    `$cert = Get-ChildItem Cert:\\CurrentUser\\My | Where-Object { $_.SubjectName.${DECODE} -ceq $wanted -and $_.FriendlyName -eq '${TEST_CERT_FRIENDLY_NAME}' -and $_.NotAfter -gt (Get-Date).AddDays(1) -and $_.HasPrivateKey } | Select-Object -First 1`,
    'if ($null -eq $cert) {',
    `  $cert = New-SelfSignedCertificate -Type Custom -Subject $subject -KeyUsage DigitalSignature -FriendlyName '${TEST_CERT_FRIENDLY_NAME}' -CertStoreLocation Cert:\\CurrentUser\\My -NotAfter (Get-Date).AddYears(1) -TextExtension @('2.5.29.37={text}1.3.6.1.5.5.7.3.3', '2.5.29.19={text}')`,
    // New-SelfSignedCertificate also puts a copy in the intermediate authorities store, which signing does not use.
    "  Remove-Item -LiteralPath (Join-Path 'Cert:\\CurrentUser\\CA' $cert.Thumbprint) -ErrorAction SilentlyContinue",
    '}',
    `Export-Certificate -Cert $cert -FilePath ${scriptVariable('CER')} -Type CERT | Out-Null`,
    'Write-Output $cert.Thumbprint',
  ].join('\n')
}

/**
 * PowerShell that reads the .pfx at `PFX` into `$certs`, its keys in memory only (`EphemeralKeySet`), its password from
 * NITRO_WINDOWS_CERT_PASSWORD, and sets `$signer` to the certificate with a private key. The password leaves the
 * script's environment as soon as it is read, before anything could start a child process that would inherit it.
 */
function readPfx(flags: 'EphemeralKeySet' | 'EphemeralKeySet, Exportable'): string[] {
  return [
    `$plain = $env:${CERT_PASSWORD_VARIABLE}`,
    `$env:${CERT_PASSWORD_VARIABLE} = $null`,
    "if ($null -eq $plain) { $plain = '' }",
    `$certs = [${X509}.X509Certificate2Collection]::new()`,
    `try { $certs.Import(${scriptVariable('PFX')}, $plain, [${X509}.X509KeyStorageFlags]'${flags}') } catch { throw ('Could not open it (is ${CERT_PASSWORD_VARIABLE} its password?): ' + $(if ($null -ne $_.Exception.InnerException) { $_.Exception.InnerException.Message } else { $_.Exception.Message })) }`,
    '$signer = @($certs | Where-Object { $_.HasPrivateKey })[0]',
    "if ($null -eq $signer) { throw 'It has no certificate with a private key.' }",
  ]
}

/** PowerShell for `$intermediates`: the .pfx's certificates but the signer and self-signed roots (never stored: adding one to `CurrentUser\Root` asks the user). */
const INTERMEDIATES = '$intermediates = @($certs | Where-Object { $_.Thumbprint -ne $signer.Thumbprint -and [Convert]::ToBase64String($_.SubjectName.RawData) -ne [Convert]::ToBase64String($_.IssuerName.RawData) })'

/**
 * PowerShell that reads a .pfx (`PFX`) without storing anything and prints as JSON: the signing certificate's
 * thumbprint and subject, whether the subject is the publisher (`PUBLISHER`), whether the user's store already has it,
 * with its private key or as a public copy only (whose public part it gives, to put back after signing), and the
 * file's intermediate certificates (its other certificates but self-signed roots) with whether the user's
 * intermediate authorities store (`CurrentUser\CA`, which includes the machine's) has each.
 */
export function pfxInspectScript(): string {
  return [
    NORMAL_NAME,
    ...readPfx('EphemeralKeySet'),
    "$existing = Get-Item -LiteralPath ('Cert:\\CurrentUser\\My\\' + $signer.Thumbprint) -ErrorAction SilentlyContinue",
    '$stored = [pscustomobject]@{',
    '  present = $null -ne $existing',
    '  hasKey = ($null -ne $existing -and $existing.HasPrivateKey)',
    '  publicPart = $(if ($null -ne $existing -and -not $existing.HasPrivateKey) { [Convert]::ToBase64String($existing.RawData) } else { $null })',
    '}',
    INTERMEDIATES,
    "$chain = @($intermediates | ForEach-Object { [pscustomobject]@{ thumbprint = $_.Thumbprint; present = $null -ne (Get-Item -LiteralPath ('Cert:\\CurrentUser\\CA\\' + $_.Thumbprint) -ErrorAction SilentlyContinue) } })",
    `$same = ($signer.SubjectName.${DECODE} -ceq (& $normal ${scriptVariable('PUBLISHER')}))`,
    '[pscustomobject]@{ thumbprint = $signer.Thumbprint; subject = $signer.Subject; matchesPublisher = $same; stored = $stored; chain = $chain } | ConvertTo-Json -Compress -Depth 4',
  ].join('\n')
}

/**
 * PowerShell that puts what `plannedImport` lists from the .pfx (`PFX`) into the current user's stores: the signing
 * certificate with its private key, not exportable, into `My` (when `SIGNER` is 1), and the intermediates named in
 * `INTERMEDIATES` (thumbprints, comma-separated) into `CA`, for signtool to put in the signature. Nothing else, so the
 * removal knows all it has to take out: not Import-PfxCertificate, which files a .pfx's other certificates by itself,
 * and no other key the file may hold is written to disk.
 */
export function pfxImportScript(): string {
  return [
    ...readPfx('EphemeralKeySet, Exportable'),
    INTERMEDIATES,
    `$wanted = @(${scriptVariable('INTERMEDIATES')} -split ',' | Where-Object { $_ -ne '' })`,
    `$authorities = [${X509}.X509Store]::new('CA', [${X509}.StoreLocation]::CurrentUser)`,
    `$authorities.Open([${X509}.OpenFlags]::ReadWrite)`,
    `try { foreach ($cert in @($intermediates | Where-Object { $wanted -contains $_.Thumbprint })) { $authorities.Add([${X509}.X509Certificate2]::new($cert.RawData)) } } finally { $authorities.Close() }`,
    `if (${scriptVariable('SIGNER')} -eq '1') {`,
    // The signer alone, re-wrapped in memory, then stored. The password goes to .NET methods only, never to a cmdlet
    // (New-Object and ConvertTo-SecureString included): PowerShell's module logging records a cmdlet's parameter values.
    `  $alone = $signer.Export([${X509}.X509ContentType]::Pkcs12, $plain)`,
    // Writes the key to disk; it is deleted again unless the certificate that names it is in the store.
    `  $persisted = [${X509}.X509Certificate2]::new($alone, $plain, [${X509}.X509KeyStorageFlags]'PersistKeySet, UserKeySet')`,
    '  $added = $false',
    '  try {',
    `    $store = [${X509}.X509Store]::new('My', [${X509}.StoreLocation]::CurrentUser)`,
    `    $store.Open([${X509}.OpenFlags]::ReadWrite)`,
    '    try { $store.Add($persisted); $added = $true } finally { $store.Close() }',
    '  } finally {',
    '    if (-not $added) {',
    `      foreach ($key in @([${X509}.RSACertificateExtensions]::GetRSAPrivateKey($persisted), [${X509}.ECDsaCertificateExtensions]::GetECDsaPrivateKey($persisted))) {`,
    '        if ($key -is [System.Security.Cryptography.RSACng] -or $key -is [System.Security.Cryptography.ECDsaCng]) { $key.Key.Delete() }',
    '        elseif ($key -is [System.Security.Cryptography.ICspAsymmetricAlgorithm]) { $key.PersistKeyInCsp = $false; $key.Dispose() }',
    '      }',
    '    }',
    '  }',
    "  $imported = Get-Item -LiteralPath ('Cert:\\CurrentUser\\My\\' + $signer.Thumbprint) -ErrorAction SilentlyContinue",
    "  if ($null -eq $imported -or -not $imported.HasPrivateKey) { throw 'The import left no certificate with a private key in Cert:\\CurrentUser\\My.' }",
    '}',
  ].join('\n')
}

/** PowerShell that prints as JSON the subject of a store certificate (`THUMBPRINT`) and whether it is the publisher (`PUBLISHER`). */
export function storeCertificateScript(): string {
  return [
    NORMAL_NAME,
    `$cert = Get-Item -LiteralPath ('Cert:\\CurrentUser\\My\\' + ${scriptVariable('THUMBPRINT')}) -ErrorAction SilentlyContinue`,
    "if ($null -eq $cert) { throw 'No certificate with that thumbprint in Cert:\\CurrentUser\\My.' }",
    "if (-not $cert.HasPrivateKey) { throw 'The certificate in Cert:\\CurrentUser\\My has no private key to sign with.' }",
    `$same = ($cert.SubjectName.${DECODE} -ceq (& $normal ${scriptVariable('PUBLISHER')}))`,
    '[pscustomobject]@{ thumbprint = $cert.Thumbprint; subject = $cert.Subject; matchesPublisher = $same } | ConvertTo-Json -Compress -Depth 4',
  ].join('\n')
}

/**
 * PowerShell for `$crypt32`, the two crypt32.dll functions the removal calls, declared with Reflection.Emit: Add-Type
 * would run the C# compiler, a child process that a stray search path in `LIB` makes fail.
 */
const CRYPT32 = [
  `$crypt32 = [AppDomain]::CurrentDomain.DefineDynamicAssembly([Reflection.AssemblyName]::new('NitroUiWindows'), [Reflection.Emit.AssemblyBuilderAccess]::Run).DefineDynamicModule('NitroUiWindows').DefineType('NitroUiWindows.Crypt32', 'Public, Abstract, Sealed')`,
  "$crypt32.DefinePInvokeMethod('CertGetCertificateContextProperty', 'crypt32.dll', 'Public, Static, PinvokeImpl', 'Standard', [bool], [Type[]]@([IntPtr], [int], [byte[]], [int].MakeByRefType()), 'Winapi', 'Unicode').SetImplementationFlags('PreserveSig')",
  "$crypt32.DefinePInvokeMethod('CryptSetKeyIdentifierProperty', 'crypt32.dll', 'Public, Static, PinvokeImpl', 'Standard', [bool], [Type[]]@([IntPtr], [int], [int], [IntPtr], [IntPtr], [IntPtr]), 'Winapi', 'Unicode').SetImplementationFlags('PreserveSig')",
  '$crypt32 = $crypt32.CreateType()',
]

/**
 * PowerShell for `$keyIdOf` (a certificate's key identifier, CERT_KEY_IDENTIFIER_PROP_ID, or $null) and `$deleteKeyId`
 * (deletes what the store keeps under a key identifier: CERT_KEY_PROV_INFO_PROP_ID with CRYPT_KEYID_DELETE_FLAG). The
 * store records a stored key's provider and container under the key's identifier as well (`SystemCertificates\My\Keys`),
 * and keeps that record when the certificate and the key are removed.
 */
const KEY_IDENTIFIER = [
  '$keyIdOf = { param($cert) $size = 0; if (-not $crypt32::CertGetCertificateContextProperty($cert.Handle, 20, $null, [ref]$size)) { return $null }; $id = [byte[]]::new($size); if ($crypt32::CertGetCertificateContextProperty($cert.Handle, 20, $id, [ref]$size)) { , $id } else { $null } }',
  // A CRYPT_DATA_BLOB (its size, then a pointer to the bytes) followed by the bytes, in one unmanaged block.
  '$deleteKeyId = { param([byte[]]$id) $blob = [Runtime.InteropServices.Marshal]::AllocHGlobal(2 * [IntPtr]::Size + $id.Length); try { $data = [IntPtr]::new($blob.ToInt64() + 2 * [IntPtr]::Size); [Runtime.InteropServices.Marshal]::Copy($id, 0, $data, $id.Length); [Runtime.InteropServices.Marshal]::WriteInt32($blob, 0, $id.Length); [Runtime.InteropServices.Marshal]::WriteIntPtr($blob, [IntPtr]::Size, $data); [void]$crypt32::CryptSetKeyIdentifierProperty($blob, 2, 0x10, [IntPtr]::Zero, [IntPtr]::Zero, [IntPtr]::Zero) } finally { [Runtime.InteropServices.Marshal]::FreeHGlobal($blob) } }',
]

/**
 * PowerShell that removes certificates (`THUMBPRINTS`, comma-separated) from the current user's `My` store with their
 * private keys, and the store's record of each key (unless another certificate there has the same key), and
 * intermediates (`INTERMEDIATES`) from its `CA` store, then puts back the public-only copies (`PUBLIC_PARTS`, base64,
 * comma-separated) that were in `My` before.
 */
export function certificateRemovalScript(): string {
  return [
    ...CRYPT32,
    ...KEY_IDENTIFIER,
    "$keyId = { param($cert) $id = & $keyIdOf $cert; if ($null -eq $id) { '' } else { [BitConverter]::ToString($id) } }",
    `foreach ($thumbprint in @(${scriptVariable('THUMBPRINTS')} -split ',' | Where-Object { $_ -ne '' })) {`,
    "  $cert = Get-Item -LiteralPath ('Cert:\\CurrentUser\\My\\' + $thumbprint) -ErrorAction SilentlyContinue",
    '  if ($null -eq $cert) { continue }',
    '  if (-not $cert.HasPrivateKey) { Remove-Item -LiteralPath $cert.PSPath; continue }',
    '  $id = & $keyIdOf $cert',
    '  $hex = & $keyId $cert',
    '  Remove-Item -LiteralPath $cert.PSPath -DeleteKey',
    "  $shared = @(Get-ChildItem Cert:\\CurrentUser\\My | Where-Object { $hex -ne '' -and (& $keyId $_) -eq $hex })",
    '  if ($null -ne $id -and $shared.Count -eq 0) { & $deleteKeyId $id }',
    '}',
    // An intermediate already gone is done; one that cannot be removed fails the script (after the others, and after
    // the public parts are back), so `package` keeps its record and the next run tries again.
    '$failures = @()',
    `foreach ($thumbprint in @(${scriptVariable('INTERMEDIATES')} -split ',' | Where-Object { $_ -ne '' })) {`,
    "  $intermediate = Get-Item -LiteralPath ('Cert:\\CurrentUser\\CA\\' + $thumbprint) -ErrorAction SilentlyContinue",
    '  if ($null -eq $intermediate) { continue }',
    "  try { Remove-Item -LiteralPath $intermediate.PSPath } catch { $failures += ('Cert:\\CurrentUser\\CA\\' + $thumbprint + ': ' + $_.Exception.Message) }",
    '}',
    `$publicParts = @(${scriptVariable('PUBLIC_PARTS')} -split ',' | Where-Object { $_ -ne '' })`,
    'if ($publicParts.Count -gt 0) {',
    `  $store = [${X509}.X509Store]::new('My', [${X509}.StoreLocation]::CurrentUser)`,
    `  $store.Open([${X509}.OpenFlags]::ReadWrite)`,
    `  try { foreach ($part in $publicParts) { $store.Add([${X509}.X509Certificate2]::new([Convert]::FromBase64String($part))) } } finally { $store.Close() }`,
    '}',
    "if ($failures.Count -gt 0) { throw ('Could not remove ' + ($failures -join '; ')) }",
  ].join('\n')
}

/** The PowerShell `powershell` runs: UTF-8 output, and a failure reported by its message alone, not PowerShell's error record. */
export function wrappedScript(script: string): string {
  return `$ErrorActionPreference = 'Stop'\n[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)\ntry {\n${script}\n} catch {\n  [Console]::Error.WriteLine($_.Exception.Message)\n  exit 1\n}`
}

/** The environment of a script: this process's, without the certificate password unless given, with `values` as NITRO_PS_<NAME>. */
export function scriptEnvironment(base: Record<string, string | undefined>, values: Record<string, string>, password?: string): Record<string, string> {
  const env = withoutCertPassword(base)
  for (const [name, value] of Object.entries(values)) env[`NITRO_PS_${name}`] = value
  if (password !== undefined) env[CERT_PASSWORD_VARIABLE] = password
  return env
}

/** How long a certificate script may run before `package` stops it: they take a second or two. */
const SCRIPT_TIME_LIMIT_MS = 120_000

/** A certificate script that is running, and a way to stop it. */
interface RunningScript {
  output: Promise<string>
  stop: () => void
}

/**
 * Starts a script with Windows PowerShell (UTF-8 out, so a subject such as "L=München" survives JSON.parse), in a
 * console of its own (`windowsHide`): Ctrl+C, Ctrl+Break and a closed console reach `package`, which handles them, and
 * never stop an import or a removal halfway (a key stored without the certificate that names it, say). One that runs
 * past `SCRIPT_TIME_LIMIT_MS` is stopped and fails.
 */
function startPowershell(script: string, options: { cwd: string; what: string; values?: Record<string, string>; password?: string }): RunningScript {
  const child = Bun.spawn(['powershell.exe', '-NoProfile', '-NonInteractive', '-Command', wrappedScript(script)], {
    cwd: options.cwd,
    env: scriptEnvironment(process.env, options.values ?? {}, options.password),
    stdin: 'ignore',
    stdout: 'pipe',
    stderr: 'pipe',
    windowsHide: true,
  })
  let timedOut = false
  const timer = setTimeout(() => {
    timedOut = true
    child.kill()
  }, SCRIPT_TIME_LIMIT_MS)
  const output = (async () => {
    const [stdout, stderr, exitCode] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited])
    clearTimeout(timer)
    if (timedOut) throw new Error(`${options.what}: PowerShell did not finish within ${SCRIPT_TIME_LIMIT_MS / 1000} s and was stopped.`)
    if (exitCode !== 0) throw new Error(`${options.what}: ${`${stderr}\n${stdout}`.trim()}`)
    return stdout.trim()
  })()
  return { output: output, stop: () => child.kill() }
}

function powershell(script: string, options: { cwd: string; what: string; values?: Record<string, string>; password?: string }): Promise<string> {
  return startPowershell(script, options).output
}

/** Whether the user's store has a certificate already: with its private key, or a public copy only (given, to put back). */
export interface StoreEntry {
  present: boolean
  hasKey: boolean
  publicPart: string | null
}

/** An intermediate certificate of a .pfx, and whether the user's intermediate authorities store has it already. */
export interface ChainEntry {
  thumbprint: string
  present: boolean
}

/** What `inspectSigner` learned, without changing the store. */
export interface Signer {
  thumbprint: string
  subject: string
  matchesPublisher: boolean
  /** What `package` prints about the signature. */
  description: string
  /**
   * The .pfx whose signing certificate goes into the store for the signing, the store's copy of it now, and the file's
   * intermediate certificates, with whether `CurrentUser\CA` has each now.
   */
  pfx?: { path: string; password?: string; stored: StoreEntry; chain: ChainEntry[] }
  /** The test certificate's exported public part. */
  cerPath?: string
}

export function parseInspection(output: string, what: string): Pick<Signer, 'thumbprint' | 'subject' | 'matchesPublisher'> & { stored?: StoreEntry; chain: ChainEntry[] } {
  try {
    const parsed = JSON.parse(output.split(/\r?\n/).pop() ?? '') as { thumbprint: string; subject: string; matchesPublisher: boolean; stored?: StoreEntry | null; chain?: ChainEntry[] | ChainEntry | null }
    const thumbprint = normalizedThumbprint(parsed.thumbprint)
    if (thumbprint === undefined || typeof parsed.subject !== 'string' || typeof parsed.matchesPublisher !== 'boolean') throw new Error('unexpected fields')
    // ConvertTo-Json writes a one-item array as the item.
    const listed = parsed.chain === undefined || parsed.chain === null ? [] : Array.isArray(parsed.chain) ? parsed.chain : [parsed.chain]
    const chain = listed.map((entry) => {
      const chainThumbprint = normalizedThumbprint(String(entry.thumbprint))
      if (chainThumbprint === undefined || typeof entry.present !== 'boolean') throw new Error('unexpected chain')
      return { thumbprint: chainThumbprint, present: entry.present }
    })
    const stored = parsed.stored === undefined || parsed.stored === null ? undefined : parsed.stored
    return { thumbprint: thumbprint, subject: parsed.subject, matchesPublisher: parsed.matchesPublisher, ...(stored === undefined ? {} : { stored: stored }), chain: chain }
  } catch {
    throw new Error(`${what}: unexpected output:\n${output}`)
  }
}

/**
 * The certificate to sign with, checked before anything is built and without changing the store (but for the test
 * certificate, created once and kept): a .pfx is only read, a store certificate checked for its key.
 */
export async function inspectSigner(signing: Signing, options: { publisher: string; cerPath: string; cwd: string; password?: string }): Promise<Signer> {
  if (signing.kind === 'test') {
    const output = await powershell(testCertificateScript(), {
      cwd: options.cwd,
      what: 'Could not create the test certificate',
      values: { PUBLISHER: options.publisher, CER: options.cerPath },
    })
    const thumbprint = normalizedThumbprint(output.split(/\r?\n/).pop() ?? '')
    if (thumbprint === undefined) throw new Error(`Could not create the test certificate:\n${output}`)
    return { thumbprint: thumbprint, subject: options.publisher, matchesPublisher: true, cerPath: options.cerPath, description: `test certificate ${thumbprint}` }
  }
  if (signing.kind === 'pfx') {
    const what = `Could not read ${displayPath(signing.path)}`
    const output = await powershell(pfxInspectScript(), { cwd: options.cwd, what: what, values: { PFX: signing.path, PUBLISHER: options.publisher }, password: options.password })
    const { stored, chain, ...signer } = parseInspection(output, what)
    if (stored === undefined) throw new Error(`${what}: unexpected output:\n${output}`)
    return { ...signer, pfx: { path: signing.path, password: options.password, stored: stored, chain: chain }, description: `${displayPath(signing.path)} (certificate ${signer.thumbprint})` }
  }
  const what = `Could not use certificate ${signing.thumbprint}`
  const output = await powershell(storeCertificateScript(), { cwd: options.cwd, what: what, values: { THUMBPRINT: signing.thumbprint, PUBLISHER: options.publisher } })
  const { thumbprint, subject, matchesPublisher } = parseInspection(output, what)
  return { thumbprint: thumbprint, subject: subject, matchesPublisher: matchesPublisher, description: `certificate ${thumbprint}` }
}

/**
 * What an import put in the stores: signing certificates in `My` (removed with their keys afterwards), intermediates
 * in `CA`, and the public-only copies in `My` to put back.
 */
export interface Imported {
  thumbprints: string[]
  intermediates: string[]
  publicParts: string[]
}

/**
 * What importing the .pfx changes, all of it undone after the signing: its signing certificate goes into `My` with its
 * key, unless it is there with its key already (then it is used as it is, and kept), over a public-only copy (put back
 * afterwards); its intermediates go into `CA`, but those already there.
 */
export function plannedImport(signer: Pick<Signer, 'thumbprint' | 'pfx'>): Imported | undefined {
  if (signer.pfx === undefined) return undefined
  const { stored, chain } = signer.pfx
  const intermediates = chain.filter((entry) => !entry.present).map((entry) => entry.thumbprint)
  if (stored.hasKey && intermediates.length === 0) return undefined
  return {
    thumbprints: stored.hasKey ? [] : [signer.thumbprint],
    intermediates: intermediates,
    publicParts: !stored.hasKey && stored.present && stored.publicPart !== null ? [stored.publicPart] : [],
  }
}

/**
 * Where `package` records what it imported until it has removed it: a run that ends without cleaning up (killed, a
 * CI job cancelled, the PC off) leaves its record, and the next `package` removes what it names first.
 */
export function importRecordPath(env: Record<string, string | undefined> = process.env): string {
  return join(env.LOCALAPPDATA ?? join(homedir(), '.cache'), 'nitro-ui-windows', 'imported-certificates.json')
}

/**
 * An entry of the import record: what one `package` imported, and the process of that run while it signs (its ID and
 * start time, ms since the epoch, so that another process given the same ID later is not taken for it).
 */
export interface RecordedImport extends Imported {
  pid?: number
  started?: number
}

export function parseImportRecord(text: string | undefined): RecordedImport[] {
  if (text === undefined) return []
  try {
    const parsed = JSON.parse(text) as { imports?: unknown }
    if (!Array.isArray(parsed.imports)) return []
    return parsed.imports.flatMap((entry: unknown): RecordedImport[] => {
      const item = entry as Partial<RecordedImport>
      const thumbprints = Array.isArray(item.thumbprints) ? item.thumbprints.flatMap((value) => (typeof value === 'string' ? (normalizedThumbprint(value) ?? []) : [])) : []
      const intermediates = Array.isArray(item.intermediates) ? item.intermediates.flatMap((value) => (typeof value === 'string' ? (normalizedThumbprint(value) ?? []) : [])) : []
      const publicParts = Array.isArray(item.publicParts) ? item.publicParts.filter((value): value is string => typeof value === 'string' && /^[A-Za-z0-9+/=]+$/.test(value)) : []
      if (thumbprints.length === 0 && intermediates.length === 0 && publicParts.length === 0) return []
      const pid = typeof item.pid === 'number' && Number.isSafeInteger(item.pid) && item.pid > 0 ? { pid: item.pid } : {}
      const started = 'pid' in pid && typeof item.started === 'number' && Number.isFinite(item.started) && item.started > 0 ? { started: item.started } : {}
      return [{ ...pid, ...started, thumbprints: thumbprints, intermediates: intermediates, publicParts: publicParts }]
    })
  } catch {
    return []
  }
}

async function readImportRecord(path: string): Promise<RecordedImport[]> {
  return parseImportRecord(await readFile(path, 'utf8').catch((error: unknown) => {
    if (isMissingFile(error)) return undefined
    throw new Error(`Could not read ${path}, which lists the certificates an earlier \`package\` imported: make it readable and run \`package\` again.`, { cause: error })
  }))
}

async function writeImportRecord(path: string, imports: readonly RecordedImport[]): Promise<void> {
  if (imports.length === 0) {
    await rm(path, { force: true })
    return
  }
  await mkdir(join(path, '..'), { recursive: true })
  await writeFile(path, `${JSON.stringify({ imports: imports }, null, 2)}\n`)
}

function removeImported(imported: Imported, cwd: string): RunningScript {
  return startPowershell(certificateRemovalScript(), {
    cwd: cwd,
    what: `Could not remove the certificates ${importedNames(imported)} that package imported`,
    values: { THUMBPRINTS: imported.thumbprints.join(','), INTERMEDIATES: imported.intermediates.join(','), PUBLIC_PARTS: imported.publicParts.join(',') },
  })
}

/** The certificates an import put in the stores, by thumbprint. */
export function importedNames(imported: Imported): string {
  return [...imported.thumbprints, ...imported.intermediates].join(', ')
}

function sameEntry(a: RecordedImport, b: RecordedImport): boolean {
  return JSON.stringify(a) === JSON.stringify(b)
}

/** The thumbprint Windows shows for a certificate given as base64 DER: its SHA-1, in upper-case hex. */
export function certificateThumbprint(base64: string): string {
  return createHash('sha1').update(Buffer.from(base64, 'base64')).digest('hex').toUpperCase()
}

/** How far apart the start times of one process, as noted in the record and as Windows gives it now, may be. */
const START_TIME_TOLERANCE_MS = 1000

/**
 * Whether the `package` that wrote an entry still runs: a process with its ID runs, and started when the entry says
 * (an ID Windows has given to another process since does not count). An entry with no start time (Windows
 * did not give it) goes by the ID alone.
 */
export function ownerRunning(entry: RecordedImport, startTimes: ReadonlyMap<number, number>, self = process.pid): boolean {
  if (entry.pid === undefined) return false
  const started = startTimes.get(entry.pid)
  if (started === undefined) return false
  if (entry.started === undefined) return entry.pid !== self
  return Math.abs(started - entry.started) <= START_TIME_TOLERANCE_MS
}

/** What to do with one entry of the record, left by an earlier `package`. */
export interface LeftoverPlan {
  entry: RecordedImport
  /** The owner still runs: it removes what it imported itself. */
  running: boolean
  /** What to remove now. */
  remove?: Imported
  /** What stays in the record: certificates a running `package`'s entry names too, which that run is using. */
  keep?: RecordedImport
}

/**
 * Plans the removal of what earlier runs left: the entries of a run still going are left to it, and of the others
 * everything is removed but a certificate that a running run's entry names as well (kept in the record for later),
 * whose public copy is not put back either.
 */
export function planLeftovers(entries: readonly RecordedImport[], running: (entry: RecordedImport) => boolean): LeftoverPlan[] {
  const live = entries.filter(running)
  const inUse = new Set(live.flatMap((entry) => [...entry.thumbprints, ...entry.intermediates]))
  return entries.map((entry): LeftoverPlan => {
    if (live.includes(entry)) return { entry: entry, running: true }
    const split = <T>(items: readonly T[], used: (item: T) => boolean) => [items.filter((item) => !used(item)), items.filter(used)] as const
    const [thumbprints, keptThumbprints] = split(entry.thumbprints, (thumbprint) => inUse.has(thumbprint))
    const [intermediates, keptIntermediates] = split(entry.intermediates, (thumbprint) => inUse.has(thumbprint))
    const [publicParts, keptPublicParts] = split(entry.publicParts, (part) => inUse.has(certificateThumbprint(part)))
    const remove = { thumbprints: thumbprints, intermediates: intermediates, publicParts: publicParts }
    const kept = { ...entry, thumbprints: keptThumbprints, intermediates: keptIntermediates, publicParts: keptPublicParts }
    const empty = (imported: Imported) => imported.thumbprints.length === 0 && imported.intermediates.length === 0 && imported.publicParts.length === 0
    return { entry: entry, running: false, ...(empty(remove) ? {} : { remove: remove }), ...(empty(kept) ? {} : { keep: kept }) }
  })
}

/**
 * Removes what earlier runs of `package` imported and did not remove (one was killed, say), but what a run still going
 * uses. Call it holding the signing lock (`acquireSigningLock`), which every run that signs holds from its inspection
 * of the certificate until it has removed what it imported. Returns what it removed, and the entries of runs still
 * going that it left.
 */
export async function removeLeftoverImports(cwd: string, recordPath = importRecordPath()): Promise<{ removed: Imported[]; running: RecordedImport[] }> {
  const entries = await readImportRecord(recordPath)
  if (entries.length === 0) return { removed: [], running: [] }
  const startTimes = new Map<number, number>()
  for (const entry of entries) {
    const started = entry.pid === undefined ? undefined : processStartTime(entry.pid)
    if (entry.pid !== undefined && started !== undefined) startTimes.set(entry.pid, started)
  }
  const plans = planLeftovers(entries, (entry) => ownerRunning(entry, startTimes))
  const removed: Imported[] = []
  const record: RecordedImport[] = []
  let failure: unknown
  for (const plan of plans) {
    if (plan.running || failure !== undefined) {
      record.push(plan.entry)
      continue
    }
    try {
      if (plan.remove !== undefined) {
        await removeImported(plan.remove, cwd).output
        removed.push(plan.remove)
      }
      if (plan.keep !== undefined) record.push(plan.keep)
    } catch (error) {
      failure = error
      record.push(plan.entry)
    }
  }
  await writeImportRecord(recordPath, record)
  if (failure !== undefined) throw failure
  return { removed: removed, running: plans.filter((plan) => plan.running).map((plan) => plan.entry) }
}

/** Never settles: `withSigner` waits on it once a signal's handler has taken over the cleanup and the exit. */
const STOPPED = new Promise<never>(() => undefined)

/** The signals `withSigner` cleans up on: Ctrl+C, Ctrl+Break (Windows), termination, and a closed console or terminal. */
export const CLEANUP_SIGNALS: readonly NodeJS.Signals[] = process.platform === 'win32' ? ['SIGINT', 'SIGBREAK', 'SIGTERM', 'SIGHUP'] : ['SIGINT', 'SIGTERM', 'SIGHUP']

/** How long, after a signal, `withSigner` waits for the import to finish, then for the removal, before it stops them and exits. */
export const SIGNAL_WAIT_MS = 10_000

const TIMED_OUT = Symbol('timed out')

/** `promise`'s value, or TIMED_OUT if it has not settled within `ms`. */
async function within<T>(promise: Promise<T>, ms: number): Promise<T | typeof TIMED_OUT> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([promise, new Promise<typeof TIMED_OUT>((resolve) => (timer = setTimeout(() => resolve(TIMED_OUT), ms)))])
  } finally {
    clearTimeout(timer)
  }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/**
 * Runs `sign` with the signer's certificate in the store. What a .pfx needs there (its signing certificate, its
 * intermediates) goes in just before and comes out just after (the private key and the store's record of it included,
 * a public-only copy put back): on failure too, and on the `CLEANUP_SIGNALS`, after the import if one comes during it
 * (each waited for up to `SIGNAL_WAIT_MS`; what is not removed by then stays in the record). After anything else (the
 * process killed) the next `package` removes it, from the record written before the import. A cleanup that fails is
 * reported without hiding the error that ended `sign`. Call it holding the signing lock.
 */
export async function withSigner<T>(signer: Signer, cwd: string, sign: (thumbprint: string) => Promise<T>, recordPath = importRecordPath()): Promise<T> {
  const imported = plannedImport(signer)
  if (imported === undefined || signer.pfx === undefined) return sign(signer.thumbprint)

  // Windows' record of this process's start, which a later run compares with its own lookup.
  const started = processStartTime(process.pid)
  const planned: RecordedImport = { pid: process.pid, ...(started === undefined ? {} : { started: started }), ...imported }
  await writeImportRecord(recordPath, [...(await readImportRecord(recordPath)), planned])
  /** The import or the removal, whichever runs. */
  let current: RunningScript | undefined
  let released: Promise<void> | undefined
  const release = (): Promise<void> => {
    released ??= (async () => {
      current = removeImported(planned, cwd)
      await current.output
      await writeImportRecord(recordPath, (await readImportRecord(recordPath)).filter((entry) => !sameEntry(entry, planned)))
    })().catch((error: unknown) => {
      // Not kept: a signal's cleanup tries again.
      released = undefined
      throw error
    })
    return released
  }
  let importing: Promise<unknown> = Promise.resolve()
  let stopping = false
  const onSignal = (signal: NodeJS.Signals): void => {
    if (stopping) return
    stopping = true
    console.error(`\n${signal}: removing the certificates imported for signing (${importedNames(imported)}) before exiting.`)
    void (async () => {
      const seconds = SIGNAL_WAIT_MS / 1000
      let importStopped = false
      if ((await within(importing.catch(() => undefined), SIGNAL_WAIT_MS)) === TIMED_OUT) {
        current?.stop()
        importStopped = true
        console.error(`The import did not finish within ${seconds} s and was stopped.`)
      }
      let problem: string | undefined
      try {
        if ((await within(release(), SIGNAL_WAIT_MS)) === TIMED_OUT) {
          current?.stop()
          problem = `The removal did not finish within ${seconds} s and was stopped.`
        }
      } catch (error) {
        problem = errorMessage(error)
      }
      if (problem !== undefined) console.error(`${problem}\nLeft in your user store until the next nitro-ui-windows package removes them (${displayPath(recordPath)} names them): ${importedNames(imported)}.`)
      else if (importStopped) console.error('What it had stored is removed; a private key it was writing as it was stopped may be left in your user key store.')
      process.exit(130)
    })()
  }
  for (const signal of CLEANUP_SIGNALS) process.on(signal, onSignal)

  let failed = false
  try {
    current = startPowershell(pfxImportScript(), {
      cwd: cwd,
      what: `Could not import ${displayPath(signer.pfx.path)}`,
      values: { PFX: signer.pfx.path, SIGNER: imported.thumbprints.length > 0 ? '1' : '', INTERMEDIATES: imported.intermediates.join(',') },
      password: signer.pfx.password,
    })
    importing = current.output
    await importing
    if (stopping) return await STOPPED
    return await sign(signer.thumbprint)
  } catch (error) {
    // A signal ends signing tools too; the signal's handler reports it and exits.
    if (stopping) return await STOPPED
    failed = true
    throw error
  } finally {
    try {
      await release()
    } catch (cleanupError) {
      const message = `${errorMessage(cleanupError)}\nThe next nitro-ui-windows package removes it.`
      // The error that ended the signing is the one to report; a failed cleanup alone fails the run.
      if (failed) console.error(message)
      else throw new Error(message, { cause: cleanupError })
    } finally {
      for (const signal of CLEANUP_SIGNALS) process.off(signal, onSignal)
    }
  }
}
