/**
 * X.500 distinguished names as an MSIX `Publisher` takes them: the signing certificate's subject, as Windows formats it
 * (`CN="Example, Inc.", O="Example, Inc.", L=Redmond, S=Washington, C=US, OID.1.3.6.1.4.1.311.60.2.1.3=US`).
 */

/** The attribute types the package manifest schema's `ST_Publisher` allows, and `OID.<dotted number>`. */
const ATTRIBUTE = String.raw`(?:CN|L|O|OU|E|C|S|STREET|T|G|I|SN|DC|SERIALNUMBER|Description|PostalCode|POBox|Phone|X21Address|dnQualifier|OID\.(?:0|[1-9]\d*)(?:\.(?:0|[1-9]\d*))+)`

/** A value: unquoted without `, + = " < > # ;`, or quoted, with `""` for a quote inside. */
const VALUE = String.raw`(?:[^,+="<>#;]+|"(?:[^"]|"")*")`

/** `ST_Publisher` from the package manifest schema: relative names separated by a comma and one space. */
export const PUBLISHER_PATTERN = new RegExp(`^${ATTRIBUTE}=${VALUE}(?:, ${ATTRIBUTE}=${VALUE})*$`)

/** The longest `Publisher` the package manifest schema takes. */
export const MAX_PUBLISHER_LENGTH = 8192

export const PUBLISHER_FORMAT =
  'publisher must be the signing certificate\'s subject as Windows shows it, relative names separated by ", " ' +
  '(e.g. "CN=Example" or "CN=\\"Example, Inc.\\", O=\\"Example, Inc.\\", C=US")'

export function isPublisher(value: string): boolean {
  return value.length <= MAX_PUBLISHER_LENGTH && PUBLISHER_PATTERN.test(value)
}

/** The relative names of a distinguished name, in order, with quoted values unquoted. Commas inside quotes stay. */
export function parseDistinguishedName(value: string): { type: string; value: string }[] {
  const parts: string[] = []
  let current = ''
  let quoted = false
  for (const character of value) {
    if (character === '"') quoted = !quoted
    if (character === ',' && !quoted) {
      parts.push(current)
      current = ''
    } else {
      current += character
    }
  }
  parts.push(current)
  return parts.flatMap((part) => {
    const equals = part.indexOf('=')
    if (equals === -1) return []
    const raw = part.slice(equals + 1).trim()
    const unquoted = raw.length >= 2 && raw.startsWith('"') && raw.endsWith('"') ? raw.slice(1, -1).replace(/""/g, '"') : raw
    return [{ type: part.slice(0, equals).trim(), value: unquoted }]
  })
}

/** The common name in a distinguished name (`CN="Example, Inc.", O=...` → `Example, Inc.`), shown as the package's publisher. */
export function publisherDisplayName(publisher: string): string {
  const commonName = parseDistinguishedName(publisher).find((name) => name.type.toUpperCase() === 'CN')
  return commonName === undefined || commonName.value === '' ? publisher : commonName.value
}
