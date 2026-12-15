import { Link } from '@tanstack/react-router';
import project from 'virtual:project-data';

import { repositoryUrl } from '@/lib/guides';
import { site } from '@/lib/site';

import { benchEntries, formatBytes, formatMegabytes, formatMs } from './bench-data';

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
		<div className="compare">
			<table>
				<caption>The short version, from the same run</caption>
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
	);
}

const windowsReadme = `${repositoryUrl}/tree/main/packages/nitro-ui-windows#readme`;

export function Status() {
	return (
		<section aria-labelledby="status-title" className="wrap block" id="status">
			<div className="head">
				<div>
					<p className="eyebrow">Status</p>
					<h2 id="status-title">Where it runs today</h2>
				</div>
				<p>
					Both targets use NitroUI {project.nitroUiVersion}. macOS is stable. Windows ships as a preview with its own{' '}
					<a className="textlink" href={repositoryUrl + '/blob/main/packages/nitro-ui-windows/PARITY.md'}>
						feature matrix
					</a>
					.
				</p>
			</div>
			<div className="where">
				<div>
					<h3>
						macOS <span className="state live">Stable</span>
					</h3>
					<p>
						AppKit views on macOS {project.minimumMacOS} or newer, for NitroUI {project.nitroUiVersion}. Release builds,
						signing, notarization and <code>.dmg</code> packaging from the CLI.
					</p>
					<Link className="textlink" params={{ _splat: 'parity' }} to="/docs/$">
						See what works on macOS
					</Link>
				</div>
				<div>
					<h3>
						Windows <span className="state preview">Preview</span>
					</h3>
					<p>
						<a className="textlink" href={site.npm.windows}>
							nitro-ui-windows
						</a>{' '}
						renders NitroUI components with WinUI 3, C++/WinRT and Hermes. Desktop APIs remain macOS-only. Missing
						features throw “not implemented on Windows yet”.
					</p>
					<a className="textlink" href={windowsReadme}>
						Read what the preview covers
					</a>
				</div>
				<div>
					<h3>
						iOS and Android <span className="state">Unchanged</span>
					</h3>
					<p>
						NitroUI builds them as before, from the same <code>src/</code>. Adding the desktop target touches nothing in{' '}
						<code>ios/</code> or <code>android/</code>.
					</p>
					<Link className="textlink" params={{ _splat: 'macos-only-code' }} to="/docs/$">
						Share code across platforms
					</Link>
				</div>
			</div>
		</section>
	);
}

export function FinalCta() {
	return (
		<section aria-labelledby="final-title" className="wrap final">
			<h2 id="final-title">Build for the desktop.</h2>
			<div className="cta">
				<a className="btn primary" href="#start">
					Choose your platform
				</a>
				<a className="btn quiet" href={repositoryUrl}>
					View on GitHub
				</a>
			</div>
		</section>
	);
}
