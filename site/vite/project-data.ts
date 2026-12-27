import { readFile } from 'node:fs/promises';
import path from 'node:path';

import { repoRoot } from './remark-guides.ts';

import { guidesPackage } from '../src/lib/guides.ts';

import type { Plugin } from 'vite';

const moduleId = 'virtual:project-data';
const resolvedId = `\0${moduleId}`;

const benchRepository = 'imranbarbhuiya/nitro-ui-desktop-bench';
/** The bench repository's branch to read, `main` unless `BENCH_REF` names another, such as a branch under review. */
const benchRef = process.env.BENCH_REF || 'main';
const benchRaw = `https://raw.githubusercontent.com/${benchRepository}/${benchRef}/`;
const benchBlob = `https://github.com/${benchRepository}/blob/${benchRef}/`;

export type BenchPlatform = 'macos' | 'windows';

/** The samples behind a median: how many there were, and the lowest and highest. */
export interface Spread {
	n: number;
	min: number;
	max: number;
}

/** One framework's medians from a benchmark run. A measure the run didn't take is left out. */
export interface BenchEntry {
	/** The run's id for the app, such as `swiftui-list`. */
	id: string;
	label: string;
	/** What draws the app's views. */
	renders: string;
	/** `true` for the NitroUI app. */
	ours?: boolean;
	/** The `.app` on disk, or on Windows the whole Release folder. */
	sizeBytes?: number;
	/** From launch to the first frame with rows, warm. */
	warmStartMs?: number;
	/** Physical footprint (private working set on Windows) with the 100,000-row list open. */
	memoryMB?: number;
	/** The same right after scrolling. */
	memoryAfterScrollMB?: number;
	/**
	 * CPU time over 30 idle seconds. Where the run also measured the compositor (`dwm.exe` on Windows), this counts it
	 * with the app's own processes, and `idleCpuOwnMs` has the app's processes alone. So do the two below.
	 */
	idleCpuMs?: number;
	idleCpuOwnMs?: number;
	/** CPU time over a 10 second scroll. */
	scrollCpuMs?: number;
	scrollCpuOwnMs?: number;
	/** CPU time per 1,000 counter updates. */
	updateCpuMs?: number;
	updateCpuOwnMs?: number;
	/** Mounting 2,000 rows that aren't virtualized. */
	mountMs?: number;
	/** The 99th percentile frame while scrolling. */
	scrollP99Ms?: number;
	/** Frames per second while scrolling. */
	scrollFps?: number;
	/** The samples behind each median above, by measure. */
	spread: Partial<Record<Exclude<keyof BenchEntry, 'id' | 'label' | 'renders' | 'ours' | 'spread'>, Spread>>;
}

/** One platform's latest run. */
export interface BenchRun {
	platform: BenchPlatform;
	/** Every measured framework's medians. */
	entries: BenchEntry[];
	/** Frameworks the run lists but didn't measure, by name, such as "React Native for Windows". */
	notRun: string[];
	/** The display's refresh rate during the run. */
	refreshHz?: number;
	/** Hardware the run was measured on, from the "Ran on" line in the run's README section. */
	hardware?: string;
	/** Date of the run, from the "Last updated" line in the run's README section. */
	date?: string;
	/** The NitroUI package measured, such as "nitro-ui-macos 0.0.6". */
	version?: string;
	/** The run's summary tables and its chart image, on GitHub. */
	summaryUrl: string;
	chartUrl: string;
}

/** The latest run on each platform. A platform is missing when the bench repository has no run for it, or couldn't be read at build time. */
export type Bench = Partial<Record<BenchPlatform, BenchRun>>;

/** How each framework draws on each platform, by run id. An id missing here is shown by its id and counted as its own renderer. */
const frameworks: Record<BenchPlatform, Partial<Record<string, { label: string; renders: string }>>> = {
	macos: {
		appkit: { label: 'AppKit', renders: 'AppKit' },
		'swiftui-list': { label: 'SwiftUI List', renders: 'SwiftUI' },
		'swiftui-lazyvstack': { label: 'SwiftUI LazyVStack', renders: 'SwiftUI' },
		'nitro-ui': { label: 'NitroUI', renders: 'AppKit' },
		electron: { label: 'Electron', renders: 'Chromium' },
		tauri: { label: 'Tauri 2', renders: 'WKWebView' },
		gpui: { label: 'GPUI', renders: 'Metal' },
		rune: { label: 'Rune', renders: 'Metal' },
		electrobun: { label: 'Electrobun', renders: 'WKWebView' },
	},
	windows: {
		winui: { label: 'WinUI 3', renders: 'WinUI 3' },
		wpf: { label: 'WPF', renders: 'WPF' },
		'nitro-ui': { label: 'NitroUI', renders: 'WinUI 3' },
		electron: { label: 'Electron', renders: 'Chromium' },
		tauri: { label: 'Tauri 2', renders: 'WebView2' },
		gpui: { label: 'GPUI', renders: 'DirectX 11' },
	},
};

/** Names for the frameworks a run lists but doesn't measure, by run id. */
const notRunNames: Partial<Record<string, string>> = { 'react-native-windows': 'React Native for Windows' };

/** The first capture of `pattern` in the first of `files` that has the file and a match. */
async function readMatch(files: string[], pattern: RegExp, what: string) {
	for (const file of files) {
		const source = await readFile(path.join(repoRoot, file), 'utf8').catch((error: unknown) => {
			if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return undefined;
			throw error;
		});
		const match = source === undefined ? undefined : pattern.exec(source)?.[1];
		if (match) return match;
	}
	throw new Error(`Couldn't read ${what} from ${files.join(' or ')}`);
}

function stripMarkdown(text: string) {
	return text
		.replaceAll(/\s*\([^)]*\)/g, '')
		.replaceAll(/\*\*|`/g, '')
		.trim();
}

/** A summary value: the median of its samples, or the number itself. */
function median(value: unknown) {
	if (typeof value === 'number') return value;
	if (typeof value === 'object' && value !== null && 'median' in value && typeof value.median === 'number') {
		return value.median;
	}
	return undefined;
}

/** A summary value's sample count and range, when it has them. */
function spread(value: unknown): Spread | undefined {
	if (typeof value !== 'object' || value === null) return undefined;
	const { n, min, max } = value as Record<string, unknown>;
	if (typeof n !== 'number' || typeof min !== 'number' || typeof max !== 'number') return undefined;
	return { n, min, max };
}

function benchEntry(platform: BenchPlatform, row: Record<string, unknown>): BenchEntry | undefined {
	if (typeof row.app !== 'string' || row.unsupported === true) return undefined;
	const size = row.size as { appDiskBytes?: unknown } | undefined;
	const framework = frameworks[platform][row.app];
	// On Windows part of every app's drawing is done in dwm.exe, so the runner also reports each CPU measure with the
	// CPU dwm.exe used over the same window. That total is the one ranked; the app's own share is kept beside it.
	const withDwm = (own: unknown, total: unknown) =>
		total === undefined ? { own: undefined, total: own } : { own, total };
	const idle = withDwm(row.idleCpuMs, row.idleWithDwmCpuMs);
	const scroll = withDwm(row.scrollCpuMs, row.scrollWithDwmCpuMs);
	const update = withDwm(row.updateCpuPer1kMs, row.updateWithDwmCpuPer1kMs);
	return {
		spread: {
			warmStartMs: spread(row.warmStartFirstFrameMs),
			memoryMB: spread(row.memBaselineFootprintMB),
			memoryAfterScrollMB: spread(row.memAfterScrollFootprintMB),
			idleCpuMs: spread(idle.total),
			idleCpuOwnMs: spread(idle.own),
			scrollCpuMs: spread(scroll.total),
			scrollCpuOwnMs: spread(scroll.own),
			updateCpuMs: spread(update.total),
			updateCpuOwnMs: spread(update.own),
			mountMs: spread(row.mountMs),
			scrollP99Ms: spread(row.scrollP99Ms),
			scrollFps: spread(row.scrollEffectiveFps),
		},
		id: row.app,
		label: framework?.label ?? row.app,
		renders: framework?.renders ?? row.app,
		ours: row.app === 'nitro-ui' || undefined,
		sizeBytes: median(size?.appDiskBytes),
		warmStartMs: median(row.warmStartFirstFrameMs),
		memoryMB: median(row.memBaselineFootprintMB),
		memoryAfterScrollMB: median(row.memAfterScrollFootprintMB),
		idleCpuMs: median(idle.total),
		idleCpuOwnMs: median(idle.own),
		scrollCpuMs: median(scroll.total),
		scrollCpuOwnMs: median(scroll.own),
		updateCpuMs: median(update.total),
		updateCpuOwnMs: median(update.own),
		mountMs: median(row.mountMs),
		scrollP99Ms: median(row.scrollP99Ms),
		scrollFps: median(row.scrollEffectiveFps),
	};
}

async function fetchJson(file: string): Promise<unknown> {
	const response = await fetch(`${benchRaw}${file}`);
	if (!response.ok) throw new Error(`${file} returned ${response.status}`);
	return response.json();
}

/**
 * One run the README shows: `section` is the README from the run's chart image to the next chart image, with the
 * run's "Last updated" and "Ran on" lines. The folder's `meta.json` names the platform and `summary.json` has each
 * framework's medians.
 */
async function readRun(imageAlt: string, chart: string, section: string): Promise<BenchRun> {
	const folder = chart.replace(/chart\.png$/, '');
	const [meta, rows] = (await Promise.all([fetchJson(`${folder}meta.json`), fetchJson(`${folder}summary.json`)])) as [
		{ platform?: unknown; machine?: { display_max_fps?: unknown } },
		Record<string, unknown>[],
	];
	const platform: BenchPlatform = meta.platform === 'windows' ? 'windows' : 'macos';
	const entries = rows.map((row) => benchEntry(platform, row)).filter((entry) => entry !== undefined);
	if (!entries.some((entry) => entry.ours)) throw new Error(`no NitroUI entry in ${folder}summary.json`);
	const notRun = rows
		.filter((row) => row.unsupported === true && typeof row.app === 'string')
		.map(
			(row) => notRunNames[row.app as string] ?? frameworks[platform][row.app as string]?.label ?? (row.app as string),
		);
	const refreshHz = meta.machine?.display_max_fps;
	const ranOn = /\*\*Ran on\*\*:\s*(.+)/.exec(section)?.[1];
	return {
		platform,
		entries,
		notRun,
		refreshHz: typeof refreshHz === 'number' ? refreshHz : undefined,
		// "14-inch MacBook Pro (`Mac15,3`), Apple M3 (8 cores), 24 GB RAM, ..." keeps the machine and the chip.
		hardware: ranOn ? stripMarkdown(ranOn).split(/,\s*/).slice(0, 2).join(', ') : undefined,
		date: /\*\*Last updated\*\*:\s*(\d{4}-\d{2}-\d{2})/.exec(section)?.[1],
		version: /nitro-ui-(?:macos|windows) \d[\w.-]*/.exec(imageAlt)?.[0],
		summaryUrl: `${benchBlob}${folder}summary.md`,
		chartUrl: `${benchBlob}${chart}`,
	};
}

/**
 * The latest run on each platform. The bench README shows one chart per platform under "Latest Results"; a platform
 * that can't be read is left out, and the others still show.
 */
async function readBench(): Promise<Bench> {
	try {
		const response = await fetch(`${benchRaw}README.md`);
		if (!response.ok) throw new Error(`the bench README returned ${response.status}`);
		const readme = await response.text();
		const charts = [...readme.matchAll(/!\[([^\]]*)\]\(([^)\s]+\/chart\.png)\)/g)];
		if (charts.length === 0) throw new Error('no chart image in the bench README');
		const runs = await Promise.all(
			charts.map(async ([, imageAlt = '', chart = ''], index) => {
				const section = readme.slice(charts[index].index, charts[index + 1]?.index);
				return readRun(imageAlt, chart, section).catch((error: unknown) => {
					console.warn(`[project-data] Couldn't read the benchmark run in ${chart}: ${String(error)}`);
					return undefined;
				});
			}),
		);
		const bench: Bench = {};
		// A platform's first chart in the README is its latest run.
		for (const run of runs) if (run) bench[run.platform] ??= run;
		return bench;
	} catch (error) {
		console.warn(
			`[project-data] Couldn't read the benchmark results, the page links to the repository only: ${String(error)}`,
		);
		return {};
	}
}

/**
 * Build-time facts about the project, exposed as `virtual:project-data`: the released version, the supported NitroUI
 * version and macOS minimum (read from the package source, never hard-coded) and the latest benchmark run, downloaded
 * once per build.
 */
export function projectData(): Plugin {
	let loaded: Promise<string> | undefined;

	const load = async () => {
		const [manifest, nitroUiVersion, minimumMacOS, bench] = await Promise.all([
			readFile(
				process.env.NITRO_DESKTOP_MANIFEST ?? path.join(repoRoot, 'packages/nitro-ui-desktop/package.json'),
				'utf8',
			),
			readMatch(
				// Releases up to 0.0.6 kept the pin in nitro-ui-macos, and the deploy reads the latest release's copy.
				['packages/desktop-tooling/src/versions.ts', `${guidesPackage}/src/versions.ts`],
				/SUPPORTED_NITRO_UI_VERSION\s*=\s*'([^']+)'/,
				'the supported NitroUI version',
			),
			readMatch(
				[`${guidesPackage}/src/config.ts`],
				/minimumMacOS:\s*z\.[\s\S]*?\.default\('([\d.]+)'\)/,
				'the default minimumMacOS',
			),
			readBench(),
		]);
		const { version, peerDependencies } = JSON.parse(manifest) as {
			version: string;
			peerDependencies: Record<string, string>;
		};
		const windowsDesktop = 'nitro-ui-windows' in peerDependencies;
		// Windows became stable in the first release with a Windows peer. Main can still deploy the previous tag.
		const windowsStatus = windowsDesktop ? 'Stable' : 'Beta';
		return `export default ${JSON.stringify({ version, windowsDesktop, windowsStatus, nitroUiVersion, minimumMacOS, bench })};`;
	};

	return {
		name: 'project-data',
		resolveId(id) {
			return id === moduleId ? resolvedId : undefined;
		},
		async load(id) {
			if (id !== resolvedId) return undefined;
			loaded ??= load();
			return loaded;
		},
	};
}
