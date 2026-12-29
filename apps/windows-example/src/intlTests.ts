import type { ProbeCheck } from './selfTestProbe'

/** 5 January 2026, 14:05:09.078 UTC, a Monday. */
const afternoon = new Date(Date.UTC(2026, 0, 5, 14, 5, 9, 78))

function parts(list: readonly { type: string; value: string }[]): string {
  return list.map((part) => `${part.type}:${part.value}`).join('|')
}

function thrown(run: () => unknown): string {
  try {
    return `no error: ${String(run())}`
  } catch (error) {
    return error instanceof Error ? error.name : String(error)
  }
}

/** The locale's own no-break and narrow spaces, as a plain space. */
function plain(text: string): string {
  return text.replace(/[\u00a0\u202f]/g, ' ')
}

/** What Intl gives and what it should: as browsers write it, for data that has been the same in every ICU since Windows 10 2004's. */
const cases: [name: string, actual: () => string, expected: string][] = [
  ['a number has grouping separators', () => (1234567.891).toLocaleString('en-US'), '1,234,567.891'],
  ['a number in German', () => (1234567.891).toLocaleString('de-DE'), '1.234.567,891'],
  ['a number in Hindi groups by lakh', () => (1234567).toLocaleString('en-IN'), '12,34,567'],
  ['a number in Arabic digits', () => (123).toLocaleString('ar-EG'), '١٢٣'],
  ['a numbering system in the locale', () => (123).toLocaleString('en-u-nu-deva'), '१२३'],
  ['no grouping', () => (12345).toLocaleString('en-US', { useGrouping: false }), '12345'],
  ['fraction digits', () => (2.5).toLocaleString('en-US', { minimumFractionDigits: 2 }), '2.50'],
  ['a half rounds up, not to even', () => (2.5).toLocaleString('en-US', { maximumFractionDigits: 0 }), '3'],
  ['significant digits', () => (123456).toLocaleString('en-US', { maximumSignificantDigits: 3 }), '123,000'],
  ['integer digits', () => (7).toLocaleString('en-US', { minimumIntegerDigits: 3 }), '007'],
  ['a percentage', () => (0.256).toLocaleString('en-US', { style: 'percent' }), '26%'],
  ['a currency', () => (-1234.5).toLocaleString('en-US', { style: 'currency', currency: 'USD' }), '-$1,234.50'],
  ['a currency without decimals', () => (1234.5).toLocaleString('en-US', { style: 'currency', currency: 'JPY' }), '¥1,235'],
  ['a currency in accounting format', () => (-5).toLocaleString('en-US', { style: 'currency', currency: 'USD', currencySign: 'accounting' }), '($5.00)'],
  ['a short currency has no decimals it does not need', () => [1000, 2e6].map((value) => value.toLocaleString('en-US', { style: 'currency', currency: 'USD', notation: 'compact', maximumFractionDigits: 1 })).join(' '), '$1K $2M'],
  ['a currency in scientific notation', () => (12345).toLocaleString('en-US', { style: 'currency', currency: 'USD', notation: 'scientific' }), '$1.235E4'],
  ["a currency's name", () => (2).toLocaleString('en-US', { style: 'currency', currency: 'eur', currencyDisplay: 'name' }), '2.00 euros'],
  ['a unit', () => (16).toLocaleString('en-US', { style: 'unit', unit: 'liter', unitDisplay: 'long' }), '16 liters'],
  ['a unit per another', () => (50).toLocaleString('en-US', { style: 'unit', unit: 'kilometer-per-hour' }), '50 km/h'],
  ['a compact number', () => (12345).toLocaleString('en-US', { notation: 'compact' }), '12K'],
  [
    'the digits a compact number resolved',
    () => {
      const resolved = new Intl.NumberFormat('en-US', { notation: 'compact' }).resolvedOptions()
      return [resolved.minimumFractionDigits, resolved.maximumFractionDigits, resolved.minimumSignificantDigits, resolved.maximumSignificantDigits].join(' ')
    },
    '0 0 1 2',
  ],
  ['a small compact number', () => (1234).toLocaleString('en-US', { notation: 'compact', compactDisplay: 'long' }), '1.2 thousand'],
  ['scientific notation', () => (12345).toLocaleString('en-US', { notation: 'scientific' }), '1.235E4'],
  ['a sign', () => (3).toLocaleString('en-US', { signDisplay: 'exceptZero' }), '+3'],
  [
    'a sign for negative numbers only',
    () => [5, -5, -0, -0.001, 0].map((value) => value.toLocaleString('en-US', { signDisplay: 'negative', maximumFractionDigits: 2 } as unknown as Intl.NumberFormatOptions)).join(' '),
    '5 -5 0 0 0',
  ],
  ['many fraction digits', () => (0.5).toLocaleString('en-US', { minimumFractionDigits: 25, maximumFractionDigits: 100 }), `0.5${'0'.repeat(24)}`],
  ['not a number, and infinity', () => `${NaN.toLocaleString('en-US')} ${(-Infinity).toLocaleString('en-US')}`, 'NaN -∞'],
  ['a list of numbers', () => [1000, 2000].toLocaleString('en-US'), '1,000,2,000'],
  [
    'the parts of a number',
    () => parts(new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).formatToParts(-1234.5)),
    'minusSign:-|currency:$|integer:1|group:,|integer:234|decimal:.|fraction:50',
  ],
  // Computed: on x64 the NaN that a division makes has its sign bit set.
  ['the parts of not a number', () => parts(new Intl.NumberFormat('en-US', { signDisplay: 'always' }).formatToParts(Number('0') / Number('0'))), 'plusSign:+|nan:NaN'],
  ['the parts of a unit', () => parts(new Intl.NumberFormat('en-US', { style: 'unit', unit: 'percent' }).formatToParts(5)), 'integer:5|unit:%'],
  ['a date and time', () => afternoon.toLocaleString('en-US', { timeZone: 'UTC' }), '1/5/2026, 2:05:09 PM'],
  ['a date', () => afternoon.toLocaleDateString('en-GB', { timeZone: 'UTC' }), '05/01/2026'],
  ['a time', () => afternoon.toLocaleTimeString('de-DE', { timeZone: 'UTC' }), '14:05:09'],
  ['a time zone', () => afternoon.toLocaleTimeString('en-US', { timeZone: 'asia/kolkata', timeStyle: 'short' }), '7:35 PM'],
  ['an offset as the time zone', () => ['+05:30', '-0800', '+02'].map((timeZone) => afternoon.toLocaleTimeString('en-US', { timeZone, timeStyle: 'short' })).join(', '), '7:35 PM, 6:05 AM, 4:05 PM'],
  ['the offset it resolved', () => ['+0530', '-08', '-00:00'].map((timeZone) => new Intl.DateTimeFormat('en-US', { timeZone }).resolvedOptions().timeZone).join(' '), '+05:30 -08:00 +00:00'],
  ['an offset out of range throws', () => thrown(() => afternoon.toLocaleString('en-US', { timeZone: '+24:00' })), 'RangeError'],
  ['`hour12` goes before the hour cycle of the locale', () => new Intl.DateTimeFormat('en-u-hc-h23', { hour: 'numeric', hour12: true }).resolvedOptions().locale, 'en'],
  ['daylight saving time', () => new Date(Date.UTC(2026, 6, 1)).toLocaleString('en-US', { timeZone: 'America/New_York', hour: 'numeric', timeZoneName: 'short' }), '8 PM EDT'],
  [
    'the parts of a date asked for',
    () => afternoon.toLocaleDateString('en-US', { timeZone: 'UTC', weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' }),
    'Monday, January 5, 2026',
  ],
  ['a date style', () => afternoon.toLocaleDateString('fr-FR', { timeZone: 'UTC', dateStyle: 'long' }), '5 janvier 2026'],
  ['a time style with another hour cycle', () => afternoon.toLocaleTimeString('en-US', { timeZone: 'UTC', timeStyle: 'medium', hour12: false }), '14:05:09'],
  ['a time style with AM and PM', () => afternoon.toLocaleTimeString('de-DE', { timeZone: 'Asia/Tokyo', timeStyle: 'short', hour12: true }), '11:05 PM'],
  ['midnight in 24 hours', () => new Date(0).toLocaleTimeString('en-US', { timeZone: 'UTC', hourCycle: 'h23' }), '00:00:00'],
  ['fractions of a second', () => afternoon.toLocaleTimeString('en-US', { timeZone: 'UTC', minute: '2-digit', second: '2-digit', fractionalSecondDigits: 3 }), '05:09.078'],
  ['a Gregorian date before 1582', () => new Date(Date.UTC(1500, 0, 1)).toLocaleDateString('en-US', { timeZone: 'UTC' }), '1/1/1500'],
  ['another calendar', () => afternoon.toLocaleDateString('en-US-u-ca-buddhist', { timeZone: 'UTC', year: 'numeric', era: 'short' }), '2569 BE'],
  ['an invalid date', () => new Date(NaN).toLocaleString('en-US'), 'Invalid Date'],
  [
    'the parts of a date',
    () => parts(new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric', hour: 'numeric' }).formatToParts(afternoon)),
    'month:Jan|literal: |day:5|literal:, |hour:2|literal: |dayPeriod:PM',
  ],
  [
    'the options a date format resolved',
    () => {
      const resolved = new Intl.DateTimeFormat('en-GB', { timeZone: 'etc/utc', month: 'short', hour: 'numeric', minute: 'numeric' }).resolvedOptions()
      return [resolved.locale, resolved.calendar, resolved.numberingSystem, resolved.timeZone, resolved.hourCycle, resolved.month, resolved.hour, resolved.minute].join(' ')
    },
    'en-GB gregory latn UTC h23 short 2-digit 2-digit',
  ],
  ['sorting accented letters', () => ['z', 'a', 'ä', 'Z'].sort((a, b) => a.localeCompare(b, 'de')).join(''), 'aäzZ'],
  ['sorting in Swedish', () => ['z', 'a', 'ä'].sort((a, b) => a.localeCompare(b, 'sv')).join(''), 'azä'],
  ['upper case first in Danish', () => `${['a', 'A'].sort(new Intl.Collator('da').compare).join('')} ${new Intl.Collator('da').resolvedOptions().caseFirst}`, 'Aa upper'],
  ['unless told otherwise', () => ['A', 'a'].sort(new Intl.Collator('da', { caseFirst: 'false' }).compare).join(''), 'aA'],
  ['sorting by the numbers in names', () => ['file10', 'file9'].sort(new Intl.Collator('en', { numeric: true }).compare).join(' '), 'file9 file10'],
  ['comparing without case and accents', () => String('résumé'.localeCompare('Resume', 'en', { sensitivity: 'base' })), '0'],
  ['comparing without case only', () => String('résumé'.localeCompare('Resume', 'en', { sensitivity: 'accent' })), '1'],
  ['comparing without punctuation', () => String('co-op'.localeCompare('coop', 'en', { ignorePunctuation: true })), '0'],
  ['upper case in Turkish', () => 'istanbul'.toLocaleUpperCase('tr'), 'İSTANBUL'],
  ['lower case in Turkish', () => 'I'.toLocaleLowerCase('tr'), 'ı'],
  ['Traditional Chinese has its own words', () => ['zh-TW', 'zh-CN'].map((locale) => (5).toLocaleString(locale, { style: 'unit', unit: 'minute', unitDisplay: 'long' }).replace(/[\d\s]/g, '')).join(' '), '分鐘 分钟'],
  ['a locale for zh-TW', () => new Intl.NumberFormat('zh-TW').resolvedOptions().locale, 'zh-TW'],
  ['the closest locale there is', () => new Intl.NumberFormat(['xx', 'de-ZZ']).resolvedOptions().locale, 'de'],
  ['the locales there are', () => Intl.DateTimeFormat.supportedLocalesOf(['en-US', 'xx', 'pt-BR']).join(' '), 'en-US pt-BR'],
  ['an invalid locale throws', () => thrown(() => (1).toLocaleString('not_a_locale')), 'RangeError'],
  ['an unknown time zone throws', () => thrown(() => afternoon.toLocaleString('en-US', { timeZone: 'Mars/Base' })), 'RangeError'],
  ['an unknown unit throws', () => thrown(() => (1).toLocaleString('en-US', { style: 'unit', unit: 'parsec' })), 'RangeError'],
  ['fraction digits out of order throw', () => thrown(() => (1).toLocaleString('en-US', { minimumFractionDigits: 3, maximumFractionDigits: 1 })), 'RangeError'],
]

/** Intl on Windows' ICU (native/nitro-hermes in nitro-ui-windows). */
export function intlChecks(): ProbeCheck[] {
  const checks = cases.map(([name, actual, expected]) => {
    let detail: string
    try {
      detail = plain(actual())
    } catch (error) {
      detail = String(error)
    }
    return { name: `Intl: ${name}`, passed: detail === expected, detail: detail === expected ? detail : `${detail}, expected ${expected}` }
  })
  // `plain` would hide this one.
  const spaced = afternoon.toLocaleTimeString('en-US', { timeZone: 'UTC', timeStyle: 'short' })
  checks.push({ name: 'Intl: a plain space before AM and PM', passed: spaced === '2:05 PM', detail: JSON.stringify(spaced) })
  // Without a locale or a time zone, Windows' own: the zone Date uses for its local time.
  const resolved = new Intl.DateTimeFormat().resolvedOptions()
  const local = new Date(2026, 6, 1, 9, 30)
  const time = local.toLocaleTimeString('en-US', { timeStyle: 'short' })
  checks.push({
    name: 'Intl: the locale and time zone are the ones Windows is set to',
    passed: time === '9:30 AM' && resolved.locale.length >= 2 && (1000).toLocaleString() === (1000).toLocaleString(resolved.locale),
    detail: `${resolved.locale}, ${resolved.timeZone}: ${time}, ${local.toLocaleString()}, ${(1234567.5).toLocaleString()}`,
  })
  return checks
}

/** Microseconds per call, for the calls an app makes in a list. */
export function intlTimings(): string {
  const names = Array.from({ length: 2000 }, (_, index) => `name ${(index * 7919) % 2000}`)
  const measure = (label: string, count: number, run: (index: number) => void) => {
    const start = performance.now()
    for (let index = 0; index < count; index++) run(index)
    return `${label} ${(((performance.now() - start) * 1000) / count).toFixed(1)}`
  }
  return [
    measure('first number', 1, () => (1234.5).toLocaleString('pl-PL')),
    measure('first date', 1, () => afternoon.toLocaleString('pl-PL')),
    measure('numbers', 5000, (index) => index.toLocaleString()),
    measure('dates', 5000, (index) => new Date(index * 1e7).toLocaleDateString()),
    measure('sort of 2,000 by localeCompare', 1, () => names.slice().sort((a, b) => a.localeCompare(b))),
  ].join(', ')
}
