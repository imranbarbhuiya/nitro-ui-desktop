import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { displayPath } from '#tooling/files'
import { runCapture } from '#tooling/run'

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
 * NITRO_WINDOWS_CERT_PASSWORD, and sets `$signer` to the certificate with a private key.
 */
function readPfx(flags: 'EphemeralKeySet' | 'EphemeralKeySet, Exportable'): string[] {
  return [
    `$plain = $env:${CERT_PASSWORD_VARIABLE}`,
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
 * C# that keeps the import running to its end on Ctrl+C and Ctrl+Break, which reach every process of the console (the
 * `package` that started it handles them, and waits for the import before it removes what it imported), and on a
 * closed console or a logoff holds the process up to 4 s for the import to finish (Windows ends it at 5 s): stopped
 * between storing the key and storing its certificate, it would leave a key nothing names.
 */
const CONSOLE_GUARD_TYPE = [
  'delegate bool Handler(int type);',
  '[DllImport("kernel32.dll")] static extern bool SetConsoleCtrlHandler(Handler handler, bool add);',
  'static readonly Handler handler = OnEvent;',
  'static readonly System.Threading.ManualResetEvent done = new System.Threading.ManualResetEvent(false);',
  // CTRL_C_EVENT 0, CTRL_BREAK_EVENT 1; CTRL_CLOSE_EVENT 2, CTRL_LOGOFF_EVENT 5, CTRL_SHUTDOWN_EVENT 6.
  'static bool OnEvent(int type) { if (type >= 2) done.WaitOne(4000); return true; }',
  'public static void Hold() { SetConsoleCtrlHandler(handler, true); }',
  'public static void Done() { done.Set(); }',
].join(' ')

/**
 * PowerShell that puts what `plannedImport` lists from the .pfx (`PFX`) into the current user's stores: the signing
 * certificate with its private key, not exportable, into `My` (when `SIGNER` is 1), and the intermediates named in
 * `INTERMEDIATES` (thumbprints, comma-separated) into `CA`, for signtool to put in the signature. Nothing else, so the
 * removal knows all it has to take out: not Import-PfxCertificate, which files a .pfx's other certificates by itself,
 * and no other key the file may hold is written to disk.
 */
export function pfxImportScript(): string {
  return [
    `Add-Type -Namespace NitroUiWindows -Name ConsoleGuard -MemberDefinition '${CONSOLE_GUARD_TYPE}'`,
    '[NitroUiWindows.ConsoleGuard]::Hold()',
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
    '[NitroUiWindows.ConsoleGuard]::Done()',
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
 * C# for the removal: a certificate's key identifier, and deleting what the store keeps under it. The store records a
 * stored key's provider and container under the key's identifier as well (`SystemCertificates\My\Keys`), and keeps
 * that record when the certificate and the key are removed.
 */
const KEY_IDENTIFIER_TYPE = [
  '[StructLayout(LayoutKind.Sequential)] public struct Blob { public int Size; public IntPtr Data; }',
  '[DllImport("crypt32.dll", SetLastError = true)] static extern bool CertGetCertificateContextProperty(IntPtr context, int id, byte[] data, ref int size);',
  '[DllImport("crypt32.dll", SetLastError = true, CharSet = CharSet.Unicode)] static extern bool CryptSetKeyIdentifierProperty(ref Blob keyId, int propId, int flags, string computer, IntPtr reserved, IntPtr data);',
  // CERT_KEY_IDENTIFIER_PROP_ID
  'public static byte[] Of(IntPtr context) { int size = 0; if (!CertGetCertificateContextProperty(context, 20, null, ref size)) return null; var data = new byte[size]; return CertGetCertificateContextProperty(context, 20, data, ref size) ? data : null; }',
  // CERT_KEY_PROV_INFO_PROP_ID with CRYPT_KEYID_DELETE_FLAG
  'public static bool Delete(byte[] id) { var pinned = GCHandle.Alloc(id, GCHandleType.Pinned); try { var blob = new Blob { Size = id.Length, Data = pinned.AddrOfPinnedObject() }; return CryptSetKeyIdentifierProperty(ref blob, 2, 0x10, null, IntPtr.Zero, IntPtr.Zero); } finally { pinned.Free(); } }',
].join(' ')

/**
 * PowerShell that removes certificates (`THUMBPRINTS`, comma-separated) from the current user's `My` store with their
 * private keys, and the store's record of each key (unless another certificate there has the same key), and
 * intermediates (`INTERMEDIATES`) from its `CA` store, then puts back the public-only copies (`PUBLIC_PARTS`, base64,
 * comma-separated) that were in `My` before.
 */
export function certificateRemovalScript(): string {
  return [
    `Add-Type -Namespace NitroUiWindows -Name KeyIdentifier -MemberDefinition '${KEY_IDENTIFIER_TYPE}'`,
    "$keyId = { param($cert) $id = [NitroUiWindows.KeyIdentifier]::Of($cert.Handle); if ($null -eq $id) { '' } else { [BitConverter]::ToString($id) } }",
    `foreach ($thumbprint in @(${scriptVariable('THUMBPRINTS')} -split ',' | Where-Object { $_ -ne '' })) {`,
    "  $cert = Get-Item -LiteralPath ('Cert:\\CurrentUser\\My\\' + $thumbprint) -ErrorAction SilentlyContinue",
    '  if ($null -eq $cert) { continue }',
    '  if (-not $cert.HasPrivateKey) { Remove-Item -LiteralPath $cert.PSPath; continue }',
    '  $id = [NitroUiWindows.KeyIdentifier]::Of($cert.Handle)',
    '  $hex = & $keyId $cert',
    '  Remove-Item -LiteralPath $cert.PSPath -DeleteKey',
    "  $shared = @(Get-ChildItem Cert:\\CurrentUser\\My | Where-Object { $hex -ne '' -and (& $keyId $_) -eq $hex })",
    '  if ($null -ne $id -and $shared.Count -eq 0) { [void][NitroUiWindows.KeyIdentifier]::Delete($id) }',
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

/** Runs a script with Windows PowerShell (UTF-8 out, so a subject such as "L=München" survives JSON.parse). */
async function powershell(script: string, options: { cwd: string; what: string; values?: Record<string, string>; password?: string }): Promise<string> {
  const env = scriptEnvironment(process.env, options.values ?? {}, options.password)
  const result = await runCapture(['powershell.exe', '-NoProfile', '-NonInteractive', '-Command', wrappedScript(script)], { cwd: options.cwd, env: env })
  if (result.exitCode !== 0) throw new Error(`${options.what}: ${`${result.stderr}\n${result.stdout}`.trim()}`)
  return result.stdout.trim()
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

/** An entry of the import record: what one `package` imported, and that run's process ID while it signs. */
export interface RecordedImport extends Imported {
  pid?: number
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
      return [{ ...pid, thumbprints: thumbprints, intermediates: intermediates, publicParts: publicParts }]
    })
  } catch {
    return []
  }
}

async function readImportRecord(path: string): Promise<RecordedImport[]> {
  return parseImportRecord(await readFile(path, 'utf8').catch(() => undefined))
}

async function writeImportRecord(path: string, imports: readonly RecordedImport[]): Promise<void> {
  if (imports.length === 0) {
    await rm(path, { force: true })
    return
  }
  await mkdir(join(path, '..'), { recursive: true })
  await writeFile(path, `${JSON.stringify({ imports: imports }, null, 2)}\n`)
}

async function removeImported(imported: Imported, cwd: string): Promise<void> {
  await powershell(certificateRemovalScript(), {
    cwd: cwd,
    what: `Could not remove the certificates ${[...imported.thumbprints, ...imported.intermediates].join(', ')} that package imported`,
    values: { THUMBPRINTS: imported.thumbprints.join(','), INTERMEDIATES: imported.intermediates.join(','), PUBLIC_PARTS: imported.publicParts.join(',') },
  })
}

function sameEntry(a: RecordedImport, b: RecordedImport): boolean {
  return JSON.stringify(a) === JSON.stringify(b)
}

/** Whether a process with this ID is running (`process.kill` with signal 0 only checks; EPERM means it runs as someone else). */
export function processRunning(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM'
  }
}

/**
 * The record's entries an earlier `package` left: those of a run that has ended (killed, say) before it removed what it
 * imported. A running `package` (another build under the same user) is still signing with what its entry names.
 */
export function leftoverImports(imports: readonly RecordedImport[], running: (pid: number) => boolean = processRunning, self = process.pid): RecordedImport[] {
  return imports.filter((entry) => entry.pid === undefined || entry.pid === self || !running(entry.pid))
}

/** Removes what an earlier `package` imported and could not remove (it was killed, say). Returns what it removed. */
export async function removeLeftoverImports(cwd: string, recordPath = importRecordPath()): Promise<RecordedImport[]> {
  const leftovers = leftoverImports(await readImportRecord(recordPath))
  const removed: RecordedImport[] = []
  try {
    for (const imported of leftovers) {
      await removeImported(imported, cwd)
      removed.push(imported)
    }
  } finally {
    // Read again: another `package` may have added or removed its own entry meanwhile.
    if (removed.length > 0) await writeImportRecord(recordPath, (await readImportRecord(recordPath)).filter((entry) => !removed.some((done) => sameEntry(done, entry))))
  }
  return removed
}

/** Never settles: `withSigner` waits on it once a signal's handler has taken over the cleanup and the exit. */
const STOPPED = new Promise<never>(() => undefined)

/** The signals `withSigner` cleans up on: Ctrl+C, Ctrl+Break (Windows), termination, and a closed console or terminal. */
export const CLEANUP_SIGNALS: readonly NodeJS.Signals[] = process.platform === 'win32' ? ['SIGINT', 'SIGBREAK', 'SIGTERM', 'SIGHUP'] : ['SIGINT', 'SIGTERM', 'SIGHUP']

/**
 * Runs `sign` with the signer's certificate in the store. What a .pfx needs there (its signing certificate, its
 * intermediates) goes in just before and comes out just after (the private key and the store's record of it included,
 * a public-only copy put back): on failure too, on the `CLEANUP_SIGNALS` (once the import has exited, when one comes
 * during it), and after anything else (the process killed) by the next `package`, from the record written before the
 * import. A cleanup that fails is reported without hiding the error that ended `sign`.
 */
export async function withSigner<T>(signer: Signer, cwd: string, sign: (thumbprint: string) => Promise<T>, recordPath = importRecordPath()): Promise<T> {
  const imported = plannedImport(signer)
  if (imported === undefined || signer.pfx === undefined) return sign(signer.thumbprint)

  const planned: RecordedImport = { pid: process.pid, ...imported }
  await writeImportRecord(recordPath, [...(await readImportRecord(recordPath)), planned])
  let released: Promise<void> | undefined
  const release = (): Promise<void> => {
    released ??= (async () => {
      await removeImported(planned, cwd)
      await writeImportRecord(recordPath, (await readImportRecord(recordPath)).filter((entry) => !sameEntry(entry, planned)))
    })()
    return released
  }
  // The import runs to its end on a signal (see CONSOLE_GUARD_TYPE); what it stored is removed once it has exited.
  let importing: Promise<unknown> = Promise.resolve()
  let stopping = false
  const onSignal = (signal: NodeJS.Signals): void => {
    if (stopping) return
    stopping = true
    console.error(`\n${signal}: removing the imported certificate from Cert:\\CurrentUser\\My before exiting.`)
    importing.catch(() => undefined).then(release).then(
      () => process.exit(130),
      (error: unknown) => {
        console.error(`${error instanceof Error ? error.message : String(error)}\nThe next nitro-ui-windows package removes it.`)
        process.exit(130)
      },
    )
  }
  for (const signal of CLEANUP_SIGNALS) process.on(signal, onSignal)

  let failed = false
  try {
    importing = powershell(pfxImportScript(), {
      cwd: cwd,
      what: `Could not import ${displayPath(signer.pfx.path)}`,
      values: { PFX: signer.pfx.path, SIGNER: imported.thumbprints.length > 0 ? '1' : '', INTERMEDIATES: imported.intermediates.join(',') },
      password: signer.pfx.password,
    })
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
      const message = `${cleanupError instanceof Error ? cleanupError.message : String(cleanupError)}\nThe next nitro-ui-windows package removes it.`
      // The error that ended the signing is the one to report; a failed cleanup alone fails the run.
      if (failed) console.error(message)
      else throw new Error(message, { cause: cleanupError })
    } finally {
      for (const signal of CLEANUP_SIGNALS) process.off(signal, onSignal)
    }
  }
}
