import { Link } from '@tanstack/react-router';
import { useCallback, useEffect, useRef, useState } from 'react';

import { CodePanel } from './code-panel';
import { hues, ideas, layersByKey, platforms } from './data';
import { Explorer } from './explorer';
import { Code } from './highlight';
import { Inline } from './inline';

import type { Idea, LayerKey } from './data';
import type { Desktop } from './explorer';
import type { SkylogState } from './skylog';

/** Where on the screen a step counts as the one being read: a little above the middle. */
const readingLine = 0.42;

function IdeaCard({ idea, index, on }: { readonly idea: Idea; readonly index: number; readonly on: boolean }) {
	const snippet = layersByKey[idea.snippet];
	return (
		<article aria-current={on ? 'step' : undefined} className={on ? 'idea on' : 'idea'}>
			<span aria-hidden="true" className="idea-n">
				{String(index + 1).padStart(2, '0')}
			</span>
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

/**
 * The page's main exhibit: Skylog's screen as code beside Skylog itself. Pointing at a line lights up the view it
 * becomes. Reading on, the stage stays in view and comes apart, and each step lifts the layers it talks about.
 */
export function Workbench() {
	const [app, setApp] = useState<SkylogState>({ view: 0, target: 'm42', tracking: true, capturing: false, frame: 0 });
	const [desktop, setDesktop] = useState<Desktop>('mac');
	const [preview, setPreview] = useState<LayerKey>();
	const [pinned, setPinned] = useState<LayerKey>();
	/** The step being read, or `undefined` while the reader is still at the code. */
	const [step, setStep] = useState<number>();
	/** The reader's own choice of view, kept until they move on to another step. */
	const [override, setOverride] = useState<boolean>();
	const ideaRefs = useRef<(HTMLLIElement | null)[]>([]);
	const railRef = useRef<HTMLDivElement>(null);
	const stageRef = useRef<HTMLDivElement>(null);

	useEffect(() => {
		let frame = 0;
		const read = () => {
			const items = ideaRefs.current.filter((item) => item !== null);
			if (items.length === 0) return;
			// On one column the stage stays stuck above the steps, so the reading line sits in what is left below it.
			const stage = stageRef.current?.getBoundingClientRect();
			const rail = railRef.current?.getBoundingClientRect();
			const stacked = stage !== undefined && rail !== undefined && stage.left < rail.left + 40;
			const line = stacked ? stage.bottom + (innerHeight - stage.bottom) * 0.38 : innerHeight * readingLine;
			const list = items[0].parentElement;
			const listBox = list?.getBoundingClientRect();
			if (!list || !listBox || listBox.top > line + 60) {
				setStep(undefined);
				return;
			}
			// On a phone the steps sit side by side and are swiped through: the one nearest the middle is being read.
			const sideways = list.scrollWidth > list.clientWidth + 20;
			const middle = listBox.left + listBox.width / 2;
			let nearest = 0;
			let distance = Infinity;
			for (const [index, item] of items.entries()) {
				const rect = item.getBoundingClientRect();
				const away = sideways
					? Math.abs(rect.left + rect.width / 2 - middle)
					: line < rect.top
						? rect.top - line
						: line > rect.bottom
							? line - rect.bottom
							: 0;
				if (away < distance) {
					distance = away;
					nearest = index;
				}
			}
			setStep(nearest);
		};
		const onScroll = () => {
			cancelAnimationFrame(frame);
			frame = requestAnimationFrame(read);
		};
		read();
		// Captured, so swiping the steps sideways is heard as well as scrolling the page.
		document.addEventListener('scroll', onScroll, { passive: true, capture: true });
		addEventListener('resize', onScroll);
		return () => {
			cancelAnimationFrame(frame);
			document.removeEventListener('scroll', onScroll, { capture: true });
			removeEventListener('resize', onScroll);
		};
	}, []);

	// Moving on to another step hands the view back to the page.
	useEffect(() => {
		setOverride(undefined);
	}, [step]);

	const idea = step === undefined ? undefined : ideas[step];
	const pointed = preview ?? pinned;
	const active = idea ? idea.keys : pointed ? [pointed] : [];
	const layered = override ?? idea !== undefined;

	/** A part picked on the stage: at the code it stays lit; in the story it brings its step to the reading line. */
	const pick = useCallback(
		(key: LayerKey) => {
			if (step === undefined) {
				setPinned((current) => (current === key ? undefined : key));
				return;
			}
			const index = ideas.findIndex((entry) => entry.keys.includes(key));
			ideaRefs.current[index]?.scrollIntoView({
				block: 'center',
				inline: 'center',
				behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
			});
		},
		[step],
	);

	return (
		<section aria-labelledby="bench-title" className="bench wrap" id="how">
			<div className="bench-rail" ref={railRef}>
				<CodePanel
					app={app}
					desktop={desktop}
					onApp={setApp}
					onPin={(key) => setPinned((current) => (current === key ? undefined : key))}
					onPreview={setPreview}
					shown={idea ? undefined : pointed}
				/>
				<div className="bench-head">
					<p className="eyebrow">How it maps</p>
					<h2 id="bench-title">Native all the way down</h2>
					<p>
						No webview, and no canvas pretending to be a window. Every component in that file is an AppKit object you
						can find in Xcode’s view debugger.
					</p>
				</div>
				<ol className="ideas">
					{ideas.map((entry, index) => (
						<li
							key={entry.id}
							ref={(node) => {
								ideaRefs.current[index] = node;
							}}
						>
							<IdeaCard idea={entry} index={index} on={index === step} />
						</li>
					))}
				</ol>
				<p aria-hidden="true" className="ideas-dots">
					{ideas.map((entry, index) => (
						<i className={index === step ? 'on' : undefined} key={entry.id} />
					))}
				</p>
			</div>
			<div className="bench-stage" ref={stageRef}>
				<Explorer
					active={active}
					app={app}
					desktop={desktop}
					dim={idea !== undefined}
					layered={layered}
					onApp={setApp}
					onDesktop={setDesktop}
					onLayered={setOverride}
					onPick={pick}
				/>
			</div>
		</section>
	);
}
