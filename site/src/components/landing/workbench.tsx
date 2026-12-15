import { useState } from 'react';

import { CodePanel } from './code-panel';
import { Explorer } from './explorer';

import type { LayerKey } from './data';
import type { PlatformSelection } from './explorer';
import type { SkylogState } from './skylog';

export function Workbench(selection: PlatformSelection) {
	const [app, setApp] = useState<SkylogState>({ view: 0, target: 'm42', tracking: true, capturing: false, frame: 0 });
	const [preview, setPreview] = useState<LayerKey>();
	const [pinned, setPinned] = useState<LayerKey>();
	const [layered, setLayered] = useState(false);
	const [snippet, setSnippet] = useState<LayerKey>();
	const active = preview ?? snippet ?? pinned;
	function inspect(key: LayerKey) {
		setPreview(undefined);
		if (snippet) setSnippet(key);
		else setPinned((current) => (current === key ? undefined : key));
	}
	function showSource(key?: LayerKey) {
		setPreview(undefined);
		setPinned(undefined);
		setSnippet(key);
	}
	return (
		<section aria-labelledby="bench-title" className="wrap block" id="how">
			<div className="head">
				<div>
					<p className="eyebrow">How it works</p>
					<h2 id="bench-title">From JSX to native views</h2>
				</div>
				<p>
					Pick a planet or star cluster in Skylog, then switch platforms. This browser simulation shows how the same
					React state drives different native views.
				</p>
			</div>
			<div className="bench">
				<Explorer
					{...selection}
					active={active}
					app={app}
					layered={layered}
					onApp={setApp}
					onLayered={setLayered}
					onPick={inspect}
				/>
				<CodePanel
					app={app}
					device={selection.device}
					onApp={setApp}
					onPin={inspect}
					onPreview={setPreview}
					onSource={showSource}
					shown={active}
					snippet={snippet}
				/>
			</div>
		</section>
	);
}
