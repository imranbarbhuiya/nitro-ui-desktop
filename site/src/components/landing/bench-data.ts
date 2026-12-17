import project from 'virtual:project-data';

import type { BenchEntry, BenchPlatform, BenchRun } from '../../../vite/project-data.ts';

export type { BenchEntry, BenchPlatform, BenchRun } from '../../../vite/project-data.ts';

type Measure = Exclude<keyof BenchEntry, 'id' | 'label' | 'renders' | 'ours' | 'spread'>;

export interface Metric {
	key: Measure;
	name: string;
	/** What was measured, in a sentence, given how many samples NitroUI's median is of. */
	what: string | ((samples: number | undefined) => string);
	/** What was measured on Windows, when it differs. */
	whatOnWindows?: string;
	/**
	 * For a CPU measure: the same measure for the app's own processes alone. A run that has it counts the compositor
	 * (`dwm.exe` on Windows) in `key`, and `whatWithCompositor` says so.
	 */
	own?: Measure;
	whatWithCompositor?: string;
	/** What one sample is, for saying that samples overlap. */
	sample: 'run' | 'rep' | 'round';
	format: (value: number) => string;
	/** `true` when a bigger number is the better one. */
	higherIsBetter?: boolean;
}

const number = (value: number, digits: number) =>
	value.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits });

/** "176 KB", "16.4 MB", "252 MB": binary units, as Finder's "on disk" size reads. */
export function formatBytes(bytes: number) {
	const megabytes = bytes / 1_048_576;
	if (megabytes < 1) return `${number(bytes / 1_024, 0)} KB`;
	return `${number(megabytes, megabytes < 100 ? 1 : 0)} MB`;
}

export const formatMegabytes = (value: number) => `${number(value, value < 100 ? 1 : 0)} MB`;

export const formatMs = (value: number) => `${number(value, value < 100 ? 1 : 0)} ms`;

/** Said of a CPU measure that counts the compositor. */
const withCompositor = (what: string) =>
	`${what}, by the app's own processes plus dwm.exe, the Windows compositor, which does part of every app's drawing.`;

/** The measures the page charts, in the order it shows them. */
export const metrics: Metric[] = [
	{
		key: 'sizeBytes',
		name: 'App size',
		what: 'The Release .app on disk.',
		whatOnWindows:
			'The whole Release folder on disk. Installed runtimes are not counted: the Windows App Runtime that WinUI 3 and NitroUI run on, and the WebView2 Runtime Tauri runs on.',
		sample: 'run',
		format: formatBytes,
	},
	{
		key: 'warmStartMs',
		name: 'Warm start',
		what: (samples) =>
			`From launch to the first frame with rows on screen${samples ? `, median of ${samples} runs` : ''}.`,
		sample: 'run',
		format: formatMs,
	},
	{
		key: 'memoryMB',
		name: 'Memory',
		what: 'Physical footprint with the 100,000-row list open, across every process the app owns.',
		whatOnWindows: 'Private working set with the 100,000-row list open, across every process the app starts.',
		sample: 'round',
		format: formatMegabytes,
	},
	{
		key: 'scrollCpuMs',
		name: 'Scroll CPU',
		what: 'CPU time used while scrolling the list for 10 seconds.',
		own: 'scrollCpuOwnMs',
		whatWithCompositor: withCompositor('CPU time used while scrolling the list for 10 seconds'),
		sample: 'round',
		format: formatMs,
	},
	{
		key: 'idleCpuMs',
		name: 'Idle CPU',
		what: 'CPU time used over 30 seconds with the window open and nothing happening.',
		own: 'idleCpuOwnMs',
		whatWithCompositor: withCompositor('CPU time used over 30 seconds with the window open and nothing happening'),
		sample: 'round',
		format: formatMs,
	},
	{
		key: 'updateCpuMs',
		name: 'Update CPU',
		what: 'CPU time per 1,000 updates of a counter in the header, one each frame.',
		own: 'updateCpuOwnMs',
		whatWithCompositor: withCompositor('CPU time per 1,000 updates of a counter in the header, one each frame'),
		sample: 'round',
		format: formatMs,
	},
	{
		key: 'mountMs',
		name: 'Mount 2,000 rows',
		what: 'Mounting an overlay of 2,000 rows that are not virtualized.',
		sample: 'rep',
		format: formatMs,
	},
];

export interface Ranked {
	entry: BenchEntry;
	value: number;
	/** 1 is the best, by median. Entries with the same value share a place. */
	place: number;
	/**
	 * The best and worst place the entry's samples allow. They differ from `place` when its samples overlap other
	 * frameworks' samples, so the order between them isn't settled.
	 */
	first: number;
	last: number;
}

/** The frameworks that have `metric`, best first. */
export function ranked(entries: readonly BenchEntry[], metric: Metric): Ranked[] {
	const better = (a: number, b: number) => (metric.higherIsBetter ? a > b : a < b);
	const rows = entries
		.map((entry) => ({ entry, value: entry[metric.key] }))
		.filter((row): row is { entry: BenchEntry; value: number } => typeof row.value === 'number')
		.toSorted((a, b) => (metric.higherIsBetter ? b.value - a.value : a.value - b.value));
	// Each entry's range: its samples' best and worst, or the value alone when the run has no samples for it.
	const range = (row: (typeof rows)[number]) => {
		const spread = row.entry.spread[metric.key];
		if (!spread) return { best: row.value, worst: row.value };
		return metric.higherIsBetter ? { best: spread.max, worst: spread.min } : { best: spread.min, worst: spread.max };
	};
	return rows.map((row) => {
		const place = rows.findIndex((other) => other.value === row.value) + 1;
		const mine = range(row);
		const others = rows.filter((other) => other !== row).map(range);
		// As the bench README places them: an order is settled only against a framework whose every sample was better,
		// or worse, than every one of this framework's. Samples that touch count as overlapping.
		const ahead = others.filter((other) => better(other.worst, mine.best)).length;
		const behind = others.filter((other) => better(mine.worst, other.best)).length;
		return { ...row, place, first: ahead + 1, last: rows.length - behind };
	});
}

export const ordinal = (place: number) => {
	const tail = place % 100;
	const suffix = tail >= 11 && tail <= 13 ? 'th' : (['th', 'st', 'nd', 'rd'][place % 10] ?? 'th');
	return `${place}${suffix}`;
};

/** "3rd of 6", or "2nd–5th of 6" when the place isn't settled. */
export const placeOf = (row: Ranked, count: number) =>
	row.first === row.last
		? `${ordinal(row.place)} of ${count}`
		: `${ordinal(row.first)}\u2013${ordinal(row.last)} of ${count}`;

/** What `metric` measured on `platform`, for a run whose NitroUI entry is `ours`. */
export function describe(metric: Metric, platform: BenchPlatform, ours?: BenchEntry) {
	if (metric.own && ours?.[metric.own] !== undefined && metric.whatWithCompositor) return metric.whatWithCompositor;
	if (platform === 'windows' && metric.whatOnWindows) return metric.whatOnWindows;
	return typeof metric.what === 'string' ? metric.what : metric.what(ours?.spread[metric.key]?.n);
}

/** The latest run on each platform the build could read. */
export const benchRuns = project.bench;

/** The platforms with a run, macOS first. Empty when the build couldn't read the bench repository. */
export const benchPlatforms = (['macos', 'windows'] as const).filter((platform) => benchRuns[platform]);

export const platformNames: Record<BenchPlatform, string> = { macos: 'macOS', windows: 'Windows' };

/** The measured version, the machine and the date, such as "nitro-ui-macos 0.0.6, 14-inch MacBook Pro, Apple M3, measured 2026-12-10". */
export function benchCaption({ hardware, date, version }: BenchRun) {
	return [version, hardware, date ? `measured ${date}` : undefined].filter(Boolean).join(', ');
}

/** What to know before reading a run's numbers: that Windows is a preview, how settled its CPU places are, its display's frame cap, and what wasn't run. */
export function benchNotes(run: BenchRun) {
	const notes: string[] = [];
	if (run.platform === 'windows') {
		notes.push('NitroUI on Windows is a preview.');
		notes.push('CPU places come from one run of three rounds and moved between runs, so read them as ranges.');
		if (run.refreshHz) {
			notes.push(`The display ran at ${run.refreshHz}\u00A0Hz, so frame rates top out near ${run.refreshHz}\u00A0fps.`);
		}
	}
	if (run.notRun.length > 0) notes.push(`Not measured: ${run.notRun.join(', ')}.`);
	return notes;
}
