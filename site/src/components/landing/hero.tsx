import project from 'virtual:project-data';

import { repositoryUrl } from '@/lib/guides';
import { site } from '@/lib/site';

import { entryById, formatBytes, formatMegabytes, formatMs, ourEntry } from './bench-data';
import { CopyCommand } from './copy-command';
import { CreateWalkthrough } from './create-walkthrough';

/** Three numbers from the latest benchmark run, each beside Electron's for scale. Left out when the run isn't available. */
function Proof() {
	const electron = entryById('electron');
	if (!ourEntry || !electron) return null;
	const facts = [
		ourEntry.sizeBytes && electron.sizeBytes
			? { value: formatBytes(ourEntry.sizeBytes), label: 'app on disk', versus: formatBytes(electron.sizeBytes) }
			: undefined,
		ourEntry.memoryMB && electron.memoryMB
			? {
					value: formatMegabytes(ourEntry.memoryMB),
					label: 'with a 100,000-row list open',
					versus: formatMegabytes(electron.memoryMB),
				}
			: undefined,
		ourEntry.scrollCpuMs && electron.scrollCpuMs
			? {
					value: formatMs(ourEntry.scrollCpuMs),
					label: 'of CPU to scroll it for 10 s',
					versus: formatMs(electron.scrollCpuMs),
				}
			: undefined,
	].filter((fact) => fact !== undefined);
	if (facts.length === 0) return null;
	return (
		<div className="proof">
			<ul>
				{facts.map((fact) => (
					<li key={fact.label}>
						<b>{fact.value}</b>
						<span>{fact.label}</span>
						<small>Electron: {fact.versus}</small>
					</li>
				))}
			</ul>
			<a className="textlink" href="#benchmark">
				Measured against eight other frameworks, including where it loses
			</a>
		</div>
	);
}

export function Hero() {
	return (
		<section aria-labelledby="hero-title" className="hero wrap">
			<a className="status-pill" href="#status">
				<b>v{project.version}</b>
				<span>macOS available</span>
				<span>Windows in preview</span>
			</a>
			<h1 id="hero-title">
				Write React. <span>Ship a real Mac app.</span>
			</h1>
			<p className="lede">
				NitroUI Desktop renders your <a href={site.nitroUi}>NitroUI</a> components as real AppKit views, with no webview
				in between. The same <code>src/</code> keeps building for iOS and Android.
			</p>
			<div className="cta">
				<CopyCommand command="bunx nitro-ui-macos create MyApp" />
				<a className="btn primary" href="#start">
					Get started
				</a>
				<a className="btn quiet" href={repositoryUrl}>
					<svg aria-hidden="true" fill="currentColor" height="18" viewBox="0 0 16 16" width="18">
						<path d="M8 .2a8 8 0 0 0-2.53 15.59c.4.07.55-.17.55-.38v-1.33c-2.23.48-2.7-1.07-2.7-1.07-.36-.92-.89-1.17-.89-1.17-.73-.5.05-.49.05-.49.8.06 1.23.83 1.23.83.72 1.22 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82a7.6 7.6 0 0 1 4 0c1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48v2.2c0 .21.15.46.55.38A8 8 0 0 0 8 .2Z" />
					</svg>
					GitHub
				</a>
			</div>
			<CreateWalkthrough />
			<Proof />
		</section>
	);
}
