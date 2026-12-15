import { Link } from '@tanstack/react-router';
import { useState } from 'react';

import { CodePanel } from './code-panel';
import { hues, ideas, layersByKey, platforms } from './data';
import { Explorer } from './explorer';
import { Code } from './highlight';
import { Inline } from './inline';

import type { Idea, LayerKey } from './data';
import type { Desktop } from './explorer';
import type { SkylogState } from './skylog';

function IdeaCard({ idea }: { readonly idea: Idea }) {
	const snippet = layersByKey[idea.snippet];
	return (
		<article className="idea">
			<h3>{idea.title}</h3>
			<p>
				<Inline text={idea.text} />
			</p>
			<ul className="maps">
				{idea.keys.map((key) => {
					const layer = layersByKey[key];
					return (
						<li key={key} style={{ '--hue': hues[key] }}>
							<b className={layer.plain ? 'plain' : undefined}>{layer.name}</b>
							<span className="becomes">
								{platforms.map((platform) => (
									<span className={layer[platform.key].kind} key={platform.key}>
										<i>{platform.name}</i> {layer[platform.key].text}
									</span>
								))}
							</span>
						</li>
					);
				})}
			</ul>
			<div className="idea-foot">
				<details>
					<summary>How it’s written</summary>
					<pre>
						<Code own={snippet.own} source={snippet.code} />
					</pre>
				</details>
				<Link className="textlink" to={idea.href}>
					Read the guide
				</Link>
			</div>
		</article>
	);
}

const topics = ['Window', 'Sidebar & toolbar', 'Shared views', 'Controls', 'Custom components'];

export function Workbench() {
	const [app, setApp] = useState<SkylogState>({ view: 0, target: 'm42', tracking: true, capturing: false, frame: 0 });
	const [desktop, setDesktop] = useState<Desktop>('mac');
	const [preview, setPreview] = useState<LayerKey>();
	const [pinned, setPinned] = useState<LayerKey>();

	const [idea, setIdea] = useState<Idea>();
	const [layered, setLayered] = useState(false);
	const pointed = preview ?? pinned;

	function select(entry?: Idea) {
		setIdea(entry);
		setLayered(Boolean(entry));
		setPreview(undefined);
		setPinned(undefined);
	}

	function pick(key: LayerKey) {
		if (idea) select(ideas.find((entry) => entry.keys.includes(key)));
		else setPinned((current) => (current === key ? undefined : key));
	}

	return (
		<section aria-labelledby="bench-title" className="wrap block" id="how">
			<div className="head">
				<div>
					<p className="eyebrow">How it works</p>
					<h2 id="bench-title">From React to AppKit and WinUI 3</h2>
				</div>
				<p>
					Try the controls in Skylog, a browser demo of a stargazing app. Change a value in the code or pick a layer to
					see which native views render it.
				</p>
			</div>
			<div aria-label="Explore Skylog" className="topics" role="group">
				<button aria-pressed={!idea} onClick={() => select()} type="button">
					Live code
				</button>
				{ideas.map((entry, index) => (
					<button aria-pressed={idea === entry} key={entry.id} onClick={() => select(entry)} type="button">
						{topics[index]}
					</button>
				))}
			</div>
			<div className="bench">
				<div className="bench-rail">
					{idea ? (
						<IdeaCard idea={idea} key={idea.id} />
					) : (
						<CodePanel app={app} desktop={desktop} onApp={setApp} onPin={pick} onPreview={setPreview} shown={pointed} />
					)}
				</div>
				<div className="bench-stage">
					<Explorer
						active={idea?.keys ?? (pointed ? [pointed] : [])}
						app={app}
						desktop={desktop}
						dim={Boolean(idea)}
						layered={layered}
						onApp={setApp}
						onDesktop={setDesktop}
						onLayered={setLayered}
						onPick={pick}
					/>
				</div>
			</div>
		</section>
	);
}
