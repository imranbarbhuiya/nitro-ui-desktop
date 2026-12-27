import { ArrowRight, BookOpen, Sun, Sunset, Moon, ArrowUpRight } from 'lucide-react';
import { useState, useEffect, useRef } from 'react';
import project from 'virtual:project-data';

import { deviceArt, type Device } from '@/lib/devices';
import { repositoryUrl } from '@/lib/guides';
import { site } from '@/lib/site';

import { paint } from './landscape';

import type { Sky } from './landscape';

export function Scenery({ sky }: { readonly sky: Sky }) {
	const ref = useRef<HTMLCanvasElement>(null);
	useEffect(() => {
		const canvas = ref.current;
		if (!canvas) return;
		const observer = new ResizeObserver(() => {
			canvas.width = Math.max(160, Math.round((300 * canvas.clientWidth) / canvas.clientHeight));
			paint(canvas, sky);
		});
		observer.observe(canvas);
		return () => observer.disconnect();
	}, [sky]);
	return <canvas aria-hidden="true" height={300} ref={ref} />;
}

const lighting = { Morning: Sun, Sunset, Night: Moon };

const devices = [
	{ id: 'mac', name: 'macOS', status: 'Stable' },
	{ id: 'ios', name: 'iOS' },
	{ id: 'android', name: 'Android' },
	{ id: 'win', name: 'Windows', status: project.windowsStatus },
] as const;
const illustrated = devices.map((device) => ({ ...device, src: deviceArt(device.id) }));

export function Hero({ onExplore }: { readonly onExplore: (platform: Device) => void }) {
	const [sky, setSky] = useState<Sky>('Morning');
	return (
		<section aria-labelledby="hero-title" className="vista" data-sky={sky}>
			<Scenery sky={sky} />
			<div className="wrap summit">
				<a className="release-note" href={repositoryUrl + '/releases/tag/v' + project.version}>
					<b>v{project.version}</b> {project.windowsDesktop ? 'Windows support is stable' : 'Windows is in beta'}{' '}
					<ArrowUpRight size={14} />
				</a>
				<h1 id="hero-title">{site.tagline}.</h1>
				<p>
					Bring your NitroUI app from iOS and Android to macOS and Windows. Your React components render as native views
					on each platform.
				</p>
				<div className="vista-actions">
					<a href="#start">
						Get started <ArrowRight size={17} />
					</a>
					<a href="/docs">
						<BookOpen size={17} />
						Read docs
					</a>
				</div>
			</div>
			<nav aria-label="Explore native views by platform" className="device-chain">
				{illustrated.map((device) => (
					<a
						aria-label={'Explore ' + device.name + ' native views'}
						className={'isle isle-' + device.id}
						href="#how"
						key={device.id}
						onClick={() => onExplore(device.id)}
					>
						<img alt="" height={192} src={device.src} width={192} />
						<span>
							{device.name}
							{'status' in device ? <small>{device.status}</small> : null}
						</span>
					</a>
				))}
			</nav>
			<div aria-label="Time of day" className="sky-picker" role="group">
				{(Object.keys(lighting) as Sky[]).map((name) => {
					const Icon = lighting[name];
					return (
						<button
							aria-label={name}
							aria-pressed={sky === name}
							key={name}
							onClick={() => setSky(name)}
							title={name}
							type="button"
						>
							<Icon size={17} />
						</button>
					);
				})}
			</div>
		</section>
	);
}
