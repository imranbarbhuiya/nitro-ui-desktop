import {
	ArrowRight,
	BookOpen,
	Check,
	Minus,
	Square,
	X,
	RotateCcw,
	Rocket,
	Sun,
	Sunset,
	Moon,
	ArrowUpRight,
} from 'lucide-react';
import { useState, useEffect, useRef } from 'react';

import { repositoryUrl } from '@/lib/guides';

import { paint } from './landscape';

import type { Sky } from './landscape';

function Scenery({ sky }: { readonly sky: Sky }) {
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
const tasks = ['Build the interface', 'Connect shared state', 'Test on both desktops', 'Ship the app'];
const initial = [true, true, false, false];

export function Hero() {
	const [sky, setSky] = useState<Sky>('Morning');
	const [done, setDone] = useState(initial);
	const count = done.filter(Boolean).length;
	return (
		<section aria-labelledby="hero-title" className="vista" data-sky={sky}>
			<Scenery sky={sky} />
			<div className="wrap summit">
				<a className="release-note" href={repositoryUrl + '/releases/tag/v0.0.9'}>
					<b>v0.0.9</b> Windows preview is on npm <ArrowUpRight size={14} />
				</a>
				<h1 id="hero-title">One React app. Two desktops.</h1>
				<p>
					NitroUI Desktop renders native AppKit views on macOS and WinUI&nbsp;3 views on Windows. Keep your iOS and
					Android projects intact.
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
				<div className="twin-apps">
					{['macOS', 'Windows'].map((platform) => {
						const mac = platform === 'macOS';
						return (
							<div className={mac ? 'launch-mac' : 'launch-win'} key={platform}>
								<h2>
									{platform}
									<span>{mac ? 'Stable' : 'Preview'}</span>
								</h2>
								<div aria-label={platform + ' checklist preview'} className="launch-window" role="group">
									<div className="launch-bar">
										{mac ? <i aria-hidden="true" /> : <Rocket size={15} />}Launchpad
										{mac ? null : (
											<span aria-hidden="true">
												<Minus />
												<Square />
												<X />
											</span>
										)}
									</div>
									<div className="launch-body">
										<div className="launch-progress">
											<strong>{count === tasks.length ? 'Ready to ship!' : 'Release checklist'}</strong>
											<output>
												{count} / {tasks.length}
											</output>
										</div>
										<progress aria-label="Release progress" max={tasks.length} value={count} />
										{tasks.map((task, index) => (
											<label key={task}>
												<input
													checked={done[index]}
													onChange={() =>
														setDone((current) => current.map((value, i) => (i === index ? !value : value)))
													}
													type="checkbox"
												/>
												<Check size={16} />
												<span>{task}</span>
											</label>
										))}
									</div>
								</div>
							</div>
						);
					})}
				</div>
				<div className="demo-note">
					Try either preview. Both share React state.
					<button aria-label="Reset checklist" onClick={() => setDone(initial)} title="Reset checklist" type="button">
						<RotateCcw size={15} />
					</button>
				</div>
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
			</div>
		</section>
	);
}
