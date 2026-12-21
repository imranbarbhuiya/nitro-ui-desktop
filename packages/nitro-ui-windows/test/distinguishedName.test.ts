import { describe, expect, test } from 'bun:test'
import { isPublisher, parseDistinguishedName, publisherDisplayName } from '../src/distinguishedName'

/** Subjects as Windows shows them for real-world certificates (organization names made up). */
const EV = 'CN="Contoso, Ltd.", O="Contoso, Ltd.", L=Redmond, S=Washington, C=US, SERIALNUMBER=600413485, OID.2.5.4.15=Private Organization, OID.1.3.6.1.4.1.311.60.2.1.2=Washington, OID.1.3.6.1.4.1.311.60.2.1.3=US'
const OV = 'CN=Fabrikam GmbH, O=Fabrikam GmbH, L=München, S=Bayern, C=DE'
const QUOTE = 'CN="Say ""Hi"" Inc.", O=Example'
const AZURE = 'CN=Example Corp, O=Example Corp, L=Austin, S=Texas, C=US, E=signing@example.com'

describe('publisher', () => {
  test('take EV and OV subjects as Windows shows them, with quoted values and OID attributes', () => {
    for (const subject of [EV, OV, QUOTE, AZURE, 'CN=Example', 'CN=Example, O=Example Corp', 'DC=com, DC=example, CN=Build']) expect(isPublisher(subject)).toBe(true)
  })

  test('refuse what an MSIX publisher cannot be', () => {
    for (const subject of ['Example', 'CN=a,O=b', 'CN=a, O=b,', 'XX=a', 'CN=a+b', 'CN="unterminated', 'CN="a"b"', 'OID.1=a', `CN=${'a'.repeat(8200)}`]) {
      expect(isPublisher(subject)).toBe(false)
    }
  })

  test('split relative names on commas outside quotes', () => {
    expect(parseDistinguishedName(EV).slice(0, 3)).toEqual([
      { type: 'CN', value: 'Contoso, Ltd.' },
      { type: 'O', value: 'Contoso, Ltd.' },
      { type: 'L', value: 'Redmond' },
    ])
    expect(parseDistinguishedName(EV).at(-1)).toEqual({ type: 'OID.1.3.6.1.4.1.311.60.2.1.3', value: 'US' })
    expect(parseDistinguishedName(EV)).toHaveLength(9)
  })

  test('show the common name, unquoted, as the publisher display name', () => {
    expect(publisherDisplayName(EV)).toBe('Contoso, Ltd.')
    expect(publisherDisplayName(OV)).toBe('Fabrikam GmbH')
    expect(publisherDisplayName(QUOTE)).toBe('Say "Hi" Inc.')
    expect(publisherDisplayName('O=Org, CN=Someone')).toBe('Someone')
    expect(publisherDisplayName('O=Org')).toBe('O=Org')
  })
})
