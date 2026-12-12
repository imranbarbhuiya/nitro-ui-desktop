import {
	ArrowRight,
	BookOpen,
	ChevronRight,
	Sun,
	Sunset,
	Moon,
	Volume2,
	VolumeX,
	MousePointer2,
	ArrowUpRight,
} from 'lucide-react';
import { useState, useEffect, useRef } from 'react';
import project from 'virtual:project-data';

import { CopyButton } from './copy-command';
import { Code } from './highlight';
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
const controls = ['Button', 'Switch', 'Slider'] as const;

function ControlExample() {
	const [control, setControl] = useState<(typeof controls)[number]>('Button');
	const [count, setCount] = useState(0);
	const [muted, setMuted] = useState(false);
	const [volume, setVolume] = useState(65);
	const title = 'Click me · ' + count;
	const examples = {
		Button: {
			state: 'const [count, setCount] = useState(0)',
			value: `count = ${count}`,
			jsx: `<Button
  title={'Click me · ' + count}
  variant="default"
  onPress={() => setCount(count + 1)}
/>`,
		},
		Switch: {
			state: 'const [muted, setMuted] = useState(false)',
			value: `muted = ${muted}`,
			jsx: `<Switch
  accessibilityLabel="Mute"
  value={muted}
  onValueChange={setMuted}
/>`,
		},
		Slider: {
			state: 'const [volume, setVolume] = useState(65)',
			value: `volume = ${volume}`,
			jsx: `<Slider
  min={0} max={100}
  value={volume}
  onValueChange={setVolume}
/>`,
		},
	};
	const { state, value, jsx } = examples[control];
	const dependency = `import { ${control} } from 'nitro-ui-desktop'`;
	const source = `import { useState } from 'react'
${dependency}

export function Example() {
  ${state}
  return (
    ${jsx.replaceAll('\n', '\n    ')}
  )
}`;
	return (
		<div aria-label="React control examples" className="example-window" role="group">
			<div className="example-title">
				<span aria-hidden="true">
					<i />
					<i />
					<i />
				</span>
				Example.tsx
				<CopyButton key={control} label="Copy React component" text={source} />
			</div>
			<div className="example-tabs">
				{controls.map((name) => (
					<button aria-pressed={control === name} key={name} onClick={() => setControl(name)} type="button">
						{name}
					</button>
				))}
				<code>{value}</code>
			</div>
			<pre>
				<Code source={`${dependency}\n\n${jsx}`} />
			</pre>
			<div className="example-result">
				<div>
					<small>macOS preview</small>
					<a href={`/docs/controls/${control.toLowerCase()}`}>
						NS{control}
						<ArrowUpRight size={14} />
					</a>
				</div>
				{control === 'Button' ? (
					<button onClick={() => setCount(count + 1)} type="button">
						<MousePointer2 size={15} />
						{title}
					</button>
				) : null}
				{control === 'Switch' ? (
					<label>
						{muted ? <VolumeX size={17} /> : <Volume2 size={17} />} Mute{' '}
						<input
							checked={muted}
							onChange={(event) => setMuted(event.currentTarget.checked)}
							role="switch"
							type="checkbox"
						/>
					</label>
				) : null}
				{control === 'Slider' ? (
					<label>
						<input
							aria-label="Volume"
							onChange={(event) => setVolume(event.currentTarget.valueAsNumber)}
							type="range"
							value={volume}
						/>
						<output>{volume}%</output>
					</label>
				) : null}
			</div>
		</div>
	);
}

export function Hero() {
	const [sky, setSky] = useState<Sky>('Morning');
	return (
		<section aria-labelledby="hero-title" className="vista" data-sky={sky}>
			<Scenery sky={sky} />
			<div className="wrap vista-layout">
				<div className="vista-copy">
					<a className="release-note" href="#status">
						<b>v{project.version}</b> macOS available · Windows preview <ChevronRight size={14} />
					</a>
					<h1 id="hero-title">
						Build native Mac
						<br /> apps with React.
					</h1>
					<p>NitroUI Desktop renders React components as real AppKit views. Share your code with iOS and Android.</p>
					<div className="vista-actions">
						<a href="#start">
							Get started <ArrowRight size={17} />
						</a>
						<a href="/docs">
							<BookOpen size={17} /> Read docs
						</a>
					</div>
				</div>
				<ControlExample />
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
							<Icon size={18} />
						</button>
					);
				})}
			</div>
		</section>
	);
}
