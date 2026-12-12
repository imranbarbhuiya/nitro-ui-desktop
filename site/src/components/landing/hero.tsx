import { X, CodeXml, ArrowRight, Cloud, Download, RotateCcw, Snowflake, BookOpen, ChevronRight } from 'lucide-react';
import { useState, useEffect, useRef } from 'react';
import project from 'virtual:project-data';

import { Code } from './highlight';
import { paint, skies } from './landscape';

import type { Sky } from './landscape';

function Scenery({
	sky,
	clouds,
	snow,
	preview = false,
}: {
	readonly sky: Sky;
	readonly clouds: number;
	readonly snow: boolean;
	readonly preview?: boolean;
}) {
	const ref = useRef<HTMLCanvasElement>(null);
	useEffect(() => {
		const canvas = ref.current;
		if (!canvas) return;
		const render = () => {
			canvas.width = preview ? 420 : Math.max(160, Math.round((300 * canvas.clientWidth) / canvas.clientHeight));
			paint(canvas, sky, clouds, snow);
		};
		render();
		if (preview) return;
		const observer = new ResizeObserver(render);
		observer.observe(canvas);
		return () => observer.disconnect();
	}, [sky, clouds, snow, preview]);
	return <canvas aria-hidden="true" height={300} ref={ref} width={preview ? 420 : 300} />;
}

function wallpaper(sky: Sky, clouds: number, snow: boolean) {
	const canvas = document.createElement('canvas');
	canvas.width = 640;
	canvas.height = 360;
	paint(canvas, sky, clouds, snow);
	const output = document.createElement('canvas');
	output.width = 2_560;
	output.height = 1_440;
	const ctx = output.getContext('2d');
	if (!ctx) return;
	ctx.imageSmoothingEnabled = false;
	ctx.drawImage(canvas, 0, 0, output.width, output.height);
	return output.toDataURL();
}

function WallpaperExport({
	sky,
	clouds,
	snow,
}: {
	readonly sky: Sky;
	readonly clouds: number;
	readonly snow: boolean;
}) {
	const dialog = useRef<HTMLDialogElement>(null);
	const [url, setUrl] = useState<string>();
	return (
		<>
			<button
				onClick={() => {
					setUrl(wallpaper(sky, clouds, snow));
					dialog.current?.showModal();
				}}
				type="button"
			>
				<Download size={15} /> Save wallpaper
			</button>
			<dialog
				aria-label="Wallpaper preview"
				className="wallpaper-preview"
				onClose={() => setUrl(undefined)}
				ref={dialog}
			>
				{url ? (
					<>
						<img alt={`${sky} over a mountain lake`} height={1_440} src={url} width={2_560} />
						<div>
							<span>2560 × 1440</span>
							<a download={`NitroUI-${sky}.png`} href={url}>
								<Download size={16} /> Download PNG
							</a>
						</div>
					</>
				) : (
					<p>Couldn’t render the wallpaper in this browser.</p>
				)}
				<button aria-label="Close preview" onClick={() => dialog.current?.close()} type="button">
					<X size={18} />
				</button>
			</dialog>
		</>
	);
}

export function Hero() {
	const [sky, setSky] = useState<Sky>('Morning');
	const [clouds, setClouds] = useState(48);
	const [snow, setSnow] = useState(false);
	const [showCode, setShowCode] = useState(false);
	const snippet = `<Slider
  min={0} max={100}
  value={${clouds}}
  onValueChange={setClouds}
/>
<Switch
  value={${snow}}
  onValueChange={setSnow}
/>`;
	return (
		<section aria-labelledby="hero-title" className="vista" data-sky={sky}>
			<Scenery clouds={clouds} sky={sky} snow={snow} />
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
				<div aria-label="Wallpaper playground" className="palette" role="group">
					<div className="palette-bar">
						<span aria-hidden="true">
							<i />
							<i />
							<i />
						</span>{' '}
						Wallpaper Studio
						<button
							aria-label="Reset wallpaper"
							onClick={() => {
								setSky('Morning');
								setClouds(48);
								setSnow(false);
								setShowCode(false);
							}}
							title="Reset wallpaper"
							type="button"
						>
							<RotateCcw size={15} />
						</button>
					</div>
					<div className="palette-body">
						<div className="presets">
							{(Object.keys(skies) as Sky[]).map((name) => (
								<button aria-pressed={sky === name} key={name} onClick={() => setSky(name)} type="button">
									<Scenery clouds={40} preview sky={name} snow={false} />
									{name}
								</button>
							))}
						</div>
						<label>
							<Cloud size={17} /> Clouds{' '}
							<input onChange={(event) => setClouds(event.currentTarget.valueAsNumber)} type="range" value={clouds} />
							<output>{clouds}%</output>
						</label>
						<label>
							<Snowflake size={17} /> Snow{' '}
							<input
								checked={snow}
								onChange={(event) => setSnow(event.currentTarget.checked)}
								role="switch"
								type="checkbox"
							/>
						</label>
						<div className="studio-actions">
							<button aria-expanded={showCode} onClick={() => setShowCode(!showCode)} type="button">
								<CodeXml size={16} /> {showCode ? 'Hide code' : 'View code'}
							</button>
							<WallpaperExport clouds={clouds} sky={sky} snow={snow} />
						</div>
						{showCode ? (
							<div className="studio-code">
								<a href="/docs/controls">
									NitroUI Desktop controls <ChevronRight size={14} />
								</a>
								<pre>
									<Code source={snippet} />
								</pre>
							</div>
						) : null}
					</div>
				</div>
			</div>
		</section>
	);
}
