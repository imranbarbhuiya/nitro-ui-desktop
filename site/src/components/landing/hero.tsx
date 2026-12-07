import { useState } from 'react';

import { CopyCommand } from './copy-command';
import { layers } from './data';
import { Explorer } from './explorer';
import { LayerCard } from './layer-card';

import type { LayerKey } from './data';

const order = layers.map((layer) => layer.key);

export function Hero() {
	const [selected, setSelected] = useState<LayerKey>('shell');
	const [dim, setDim] = useState(false);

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
					Your components render as real platform views: AppKit on macOS today, with Windows planned. The same{' '}
					<code>src/</code> tree keeps building for iOS and Android.
				</p>
				<div className="cta">
					<CopyCommand command="bunx nitro-ui-macos create MyApp" />
					<a className="btn primary" href="#start">
						Get started
					</a>
				</div>
			</div>
			<Explorer dim={dim} onReset={() => select('shell', false)} onSelect={select} selected={selected} />
			<LayerCard onStep={step} selected={selected} />
		</section>
	);
}
