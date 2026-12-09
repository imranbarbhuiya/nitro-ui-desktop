import { useState } from 'react';

import { site } from '@/lib/site';

import { CodePanel } from './code-panel';
import { CopyCommand } from './copy-command';
import { CreateWalkthrough } from './create-walkthrough';
import { layers } from './data';
import { Explorer } from './explorer';
import { LayerCard } from './layer-card';

import type { LayerKey } from './data';
import type { SkylogState } from './skylog';

const order = layers.map((layer) => layer.key);

export function Hero() {
	const [selected, setSelected] = useState<LayerKey>('shell');
	const [dim, setDim] = useState(false);
	const [preview, setPreview] = useState<LayerKey>();
	const [tab, setTab] = useState<'part' | 'code'>('part');
	const [app, setApp] = useState<SkylogState>({ view: 0, target: 'm42', tracking: true, capturing: false, frame: 0 });

	const select = (key: LayerKey, dimOthers: boolean) => {
		setSelected(key);
		setDim(dimOthers);
	};
	const step = (delta: number) => {
		const index = order.indexOf(selected);
		select(order[(index + delta + order.length) % order.length], true);
	};

	return (
		<section aria-labelledby="hero-title" className="hero">
			<div className="hero-copy">
				<h1 id="hero-title">NitroUI apps, native on the desktop.</h1>
				<p className="lede">
					<a href={site.nitroUi}>NitroUI</a> builds native iOS and Android apps with React. NitroUI Desktop renders your
					components as real platform views: AppKit on macOS today, with Windows planned. The same <code>src/</code>{' '}
					tree keeps building for iOS and Android.
				</p>
				<div className="cta">
					<CopyCommand command="bunx nitro-ui-macos create MyApp" />
					<a className="btn primary" href="#start">
						Get started
					</a>
				</div>
				<CreateWalkthrough />
			</div>
			<Explorer
				app={app}
				dim={dim}
				onApp={setApp}
				onReset={() => select('shell', false)}
				onSelect={select}
				preview={preview}
				selected={selected}
			/>
			<div className="side">
				<div aria-label="Show" className="side-tabs" role="group">
					<button aria-pressed={tab === 'part'} onClick={() => setTab('part')} type="button">
						Selected part
					</button>
					<button aria-pressed={tab === 'code'} onClick={() => setTab('code')} type="button">
						Screen code
					</button>
				</div>
				{tab === 'part' ? (
					<LayerCard onStep={step} selected={selected} />
				) : (
					<CodePanel
						app={app}
						onApp={setApp}
						onPreview={setPreview}
						onSelect={(key) => select(key, dim)}
						selected={preview ?? selected}
					/>
				)}
			</div>
		</section>
	);
}
