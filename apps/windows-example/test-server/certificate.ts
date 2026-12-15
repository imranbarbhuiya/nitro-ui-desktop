// Windows: a certificate for the self-test's TLS endpoints (server.ts), made in memory each run. No client trusts it and
// nothing is installed: the endpoints check that the app refuses old TLS versions and untrusted certificates.
import { Buffer } from 'node:buffer'
import { generateKeyPairSync, sign } from 'node:crypto'

function derLength(length: number) {
  if (length < 0x80) return Buffer.from([length])
  const bytes: number[] = []
  for (let rest = length; rest > 0; rest >>= 8) bytes.unshift(rest & 0xff)
  return Buffer.from([0x80 | bytes.length, ...bytes])
}
const der = (tag: number, ...parts: Buffer[]) => {
  const body = Buffer.concat(parts)
  return Buffer.concat([Buffer.from([tag]), derLength(body.length), body])
}
const sequence = (...parts: Buffer[]) => der(0x30, ...parts)
function oid(dotted: string) {
  const [first = 0, second = 0, ...rest] = dotted.split('.').map(Number)
  const bytes = [40 * first + second]
  for (const value of rest) {
    const encoded = [value & 0x7f]
    for (let high = value >> 7; high > 0; high >>= 7) encoded.unshift(0x80 | (high & 0x7f))
    bytes.push(...encoded)
  }
  return der(0x06, Buffer.from(bytes))
}
const utcTime = (date: Date) => der(0x17, Buffer.from(`${date.toISOString().replace(/[-:T]/g, '').slice(2, 14)}Z`))

/** A throwaway self-signed certificate for 127.0.0.1, made in memory: no client trusts it, nothing is installed. */
export function selfSignedCertificate() {
  const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' })
  const name = sequence(der(0x31, sequence(oid('2.5.4.3'), der(0x0c, Buffer.from('nitro-ui loopback test')))))
  const algorithm = sequence(oid('1.2.840.10045.4.3.2'))
  const now = Date.now()
  const subjectAltName = sequence(oid('2.5.29.17'), der(0x04, sequence(der(0x87, Buffer.from([127, 0, 0, 1])))))
  const tbs = sequence(
    der(0xa0, der(0x02, Buffer.from([2]))),
    der(0x02, Buffer.from([0x01, ...Array.from({ length: 8 }, () => Math.floor(Math.random() * 256))])),
    algorithm,
    name,
    sequence(utcTime(new Date(now - 3600_000)), utcTime(new Date(now + 86_400_000))),
    name,
    publicKey.export({ type: 'spki', format: 'der' }),
    der(0xa3, sequence(subjectAltName)),
  )
  const signature = sign('sha256', tbs, privateKey)
  const certificate = sequence(tbs, algorithm, der(0x03, Buffer.concat([Buffer.from([0]), signature])))
  const lines = certificate.toString('base64').match(/.{1,64}/g) ?? []
  return {
    cert: `-----BEGIN CERTIFICATE-----\n${lines.join('\n')}\n-----END CERTIFICATE-----\n`,
    key: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
  }
}
