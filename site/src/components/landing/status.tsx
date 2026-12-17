import { repositoryUrl } from '@/lib/guides';

import { benchRuns, describe, formatBytes, formatMegabytes, formatMs, metrics, platformNames } from './bench-data';
import { Scenery } from './hero';

import type { BenchEntry, BenchPlatform } from './bench-data';

/**
 * The frameworks the short comparison shows on each platform, by run id: NitroUI, the platform's own UI framework,
 * and the two web shells most apps choose between.
 */
const compared: Record<BenchPlatform, string[]> = {
	macos: ['nitro-ui', 'appkit', 'electron', 'tauri'],
	windows: ['nitro-ui', 'winui', 'electron', 'tauri'],
};

/** What you write an app in with each. The benchmark measures the rest. */
const written: Partial<Record<string, string>> = {
	'nitro-ui': 'React and TypeScript',
	appkit: 'Swift',
	winui: 'C# and XAML',
	electron: 'HTML, CSS and JavaScript',
	tauri: 'HTML, CSS and JavaScript, with Rust',
};

const measures: {
	name: string;
	/** `true` for a frame rate, which the display's refresh rate caps. */
	frames?: boolean;
	value: (entry: BenchEntry) => string | undefined;
}[] = [
	{ name: 'App size', value: (entry) => (entry.sizeBytes ? formatBytes(entry.sizeBytes) : undefined) },
	{ name: 'Warm start', value: (entry) => (entry.warmStartMs ? formatMs(entry.warmStartMs) : undefined) },
	{ name: 'Memory, 100,000 rows', value: (entry) => (entry.memoryMB ? formatMegabytes(entry.memoryMB) : undefined) },
	{
		name: 'Scrolling',
		frames: true,
		value: (entry) => (entry.scrollFps ? `${Math.round(entry.scrollFps)} fps` : undefined),
	},
];

/** NitroUI next to the platform's own UI framework and the two web shells, from the same run as the chart above it. */
export function Compare({ platform }: { readonly platform: BenchPlatform }) {
	const run = benchRuns[platform];
	const ids = compared[platform];
	const columns = ids.map((id) => run?.entries.find((entry) => entry.id === id)).filter((entry) => entry !== undefined);
	if (!run || columns.length < ids.length) return null;
	const names = columns.map((entry) => entry.label);
	// What a size leaves out differs by platform; on Windows the runtimes the apps install separately aren't counted.
	const size = metrics.find((metric) => metric.key === 'sizeBytes');
	return (
		<details className="comparison">
			<summary>
				Compare {names.slice(0, -1).join(', ')} and {names.at(-1)} on {platformNames[platform]}
			</summary>
			<div className="compare">
				<table>
					<caption>Selected frameworks from the same {platformNames[platform]} run</caption>
					<thead>
						<tr>
							<td />
							{columns.map((entry) => (
								<th className={entry.ours ? 'ours' : undefined} key={entry.id} scope="col">
									{entry.ours ? 'NitroUI Desktop' : entry.label}
								</th>
							))}
						</tr>
					</thead>
					<tbody>
						<tr>
							<th scope="row">You write</th>
							{columns.map((entry) => (
								<td className={entry.ours ? 'ours' : undefined} key={entry.id}>
									{written[entry.id]}
								</td>
							))}
						</tr>
						<tr>
							<th scope="row">Drawn by</th>
							{columns.map((entry) => (
								<td className={entry.ours ? 'ours' : undefined} key={entry.id}>
									{entry.renders}
								</td>
							))}
						</tr>
						{measures.map((measure) => (
							<tr key={measure.name}>
								<th scope="row">
									{measure.frames && platform === 'windows' && run.refreshHz
										? `${measure.name}, ${run.refreshHz}\u00A0Hz display`
										: measure.name}
								</th>
								{columns.map((entry) => (
									<td className={entry.ours ? 'ours num' : 'num'} key={entry.id}>
										{measure.value(entry) ?? 'not measured'}
									</td>
								))}
							</tr>
						))}
					</tbody>
				</table>
				{size?.whatOnWindows && platform === 'windows' ? (
					<p className="compare-note">App size: {describe(size, platform)}</p>
				) : null}
			</div>
		</details>
	);
}

export function FinalCta() {
	return (
		<section aria-labelledby="final-title" className="vista final" data-sky="Night">
			<Scenery sky="Night" />
			<h2 id="final-title">Explore the example apps</h2>
			<div className="vista-actions">
				<a href={repositoryUrl + '/tree/main/apps/cross-platform-example'}>iOS + macOS ↗</a>
				<a href={repositoryUrl + '/tree/main/apps/windows-example'}>Windows ↗</a>
			</div>
		</section>
	);
}
