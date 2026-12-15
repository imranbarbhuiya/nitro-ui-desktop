import { repositoryUrl } from '@/lib/guides';

import { benchEntries, formatBytes, formatMegabytes, formatMs } from './bench-data';
import { Scenery } from './hero';

import type { BenchEntry } from './bench-data';

/** The frameworks the short comparison shows, by run id: NitroUI, the hand-written baseline, and the two web shells most apps choose between. */
const compared = ['nitro-ui', 'appkit', 'electron', 'tauri'];

/** What you write an app in with each. The benchmark measures the rest. */
const written: Partial<Record<string, string>> = {
	'nitro-ui': 'React and TypeScript',
	appkit: 'Swift',
	electron: 'HTML, CSS and JavaScript',
	tauri: 'HTML, CSS and JavaScript, with Rust',
};

const measures: { name: string; value: (entry: BenchEntry) => string | undefined }[] = [
	{ name: 'App size', value: (entry) => (entry.sizeBytes ? formatBytes(entry.sizeBytes) : undefined) },
	{ name: 'Warm start', value: (entry) => (entry.warmStartMs ? formatMs(entry.warmStartMs) : undefined) },
	{ name: 'Memory, 100,000 rows', value: (entry) => (entry.memoryMB ? formatMegabytes(entry.memoryMB) : undefined) },
	{ name: 'Scrolling', value: (entry) => (entry.scrollFps ? `${Math.round(entry.scrollFps)} fps` : undefined) },
];

/** NitroUI next to hand-written AppKit and the two web shells, from the same run as the chart above it. */
export function Compare() {
	const columns = compared
		.map((id) => benchEntries?.find((entry) => entry.id === id))
		.filter((entry) => entry !== undefined);
	if (columns.length < compared.length) return null;
	return (
		<details className="comparison">
			<summary>Compare NitroUI, AppKit, Electron and Tauri</summary>
			<div className="compare">
				<table>
					<caption>Selected frameworks from the same benchmark run</caption>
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
								<th scope="row">{measure.name}</th>
								{columns.map((entry) => (
									<td className={entry.ours ? 'ours num' : 'num'} key={entry.id}>
										{measure.value(entry) ?? 'not measured'}
									</td>
								))}
							</tr>
						))}
					</tbody>
				</table>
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
