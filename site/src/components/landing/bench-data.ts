import project from 'virtual:project-data';

import type { BenchEntry } from '../../../vite/project-data.ts';

export type { BenchEntry } from '../../../vite/project-data.ts';

type Measure = Exclude<keyof BenchEntry, 'id' | 'label' | 'renders' | 'ours'>;

export interface Metric {
	key: Measure;
	name: string;
	/** What was measured, in a sentence. */
	what: string;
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

/** The measures the page charts, in the order it shows them. */
export const metrics: Metric[] = [
	{
		key: 'sizeBytes',
		name: 'App size',
		what: 'The Release .app on disk.',
		format: formatBytes,
	},
	{
		key: 'warmStartMs',
		name: 'Warm start',
		what: 'From launch to the first frame with rows on screen, median of 20 runs.',
		format: formatMs,
	},
	{
		key: 'memoryMB',
		name: 'Memory',
		what: 'Physical footprint with the 100,000-row list open, across every process the app owns.',
		format: formatMegabytes,
	},
	{
		key: 'scrollCpuMs',
		name: 'Scroll CPU',
		what: 'CPU time used while scrolling the list for 10 seconds.',
		format: formatMs,
	},
	{
		key: 'idleCpuMs',
		name: 'Idle CPU',
		what: 'CPU time used over 30 seconds with the window open and nothing happening.',
		format: formatMs,
	},
	{
		key: 'mountMs',
		name: 'Mount 2,000 rows',
		what: 'Mounting an overlay of 2,000 rows that are not virtualized.',
		format: formatMs,
	},
];

export interface Ranked {
	entry: BenchEntry;
	value: number;
	/** 1 is the best. Entries with the same value share a place. */
	place: number;
}

/** The frameworks that have `metric`, best first. */
export function ranked(entries: readonly BenchEntry[], metric: Metric): Ranked[] {
	const rows = entries
		.map((entry) => ({ entry, value: entry[metric.key] }))
		.filter((row): row is { entry: BenchEntry; value: number } => typeof row.value === 'number')
		.toSorted((a, b) => (metric.higherIsBetter ? b.value - a.value : a.value - b.value));
	return rows.map((row) => ({ ...row, place: rows.findIndex((other) => other.value === row.value) + 1 }));
}

export const ordinal = (place: number) => {
	const tail = place % 100;
	const suffix = tail >= 11 && tail <= 13 ? 'th' : (['th', 'st', 'nd', 'rd'][place % 10] ?? 'th');
	return `${place}${suffix}`;
};

/** The latest run's entries, or `undefined` when the build couldn't read them. */
export const benchEntries = project.bench.entries;

export const ourEntry = benchEntries?.find((entry) => entry.ours);

export const entryById = (id: string) => benchEntries?.find((entry) => entry.id === id);

/** The measured version, the machine and the date, such as "nitro-ui-macos 0.0.6, 14-inch MacBook Pro, Apple M3, measured 2026-12-10". */
export function benchCaption() {
	const { hardware, date, version } = project.bench;
	return [version, hardware, date ? `measured ${date}` : undefined].filter(Boolean).join(', ');
}
