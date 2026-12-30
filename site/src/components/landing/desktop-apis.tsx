import { Link } from '@tanstack/react-router';
import { Suspense, useCallback, useEffect, useRef, useState, useTransition } from 'react';

import { repositoryUrl } from '@/lib/guides';

import { apiGroups } from './data';
import { CodeLines, lineFor } from './highlight';
import { SceneFrame, ScenePlaceholder } from './scenes/frame';

const items = apiGroups.flatMap((group) => group.items);

export function DesktopApis() {
	const [href, setHref] = useState(items[0].href);
	/** The entry the reader chose. `href` follows it once that entry's scene has loaded, so the desk never goes blank. */
	const [picked, setPicked] = useState(items[0].href);
	const [, startTransition] = useTransition();
	/** Entries shown so far: their scenes stay mounted, so a badge set or a window opened is still there later. */
	const [visited, setVisited] = useState([items[0].href]);
	/** Close enough to the screen to load a scene, and far enough onto it to play one. */
	const [near, setNear] = useState(false);
	const [seen, setSeen] = useState(false);
	/** The line of an entry's example its scene's callback last ran, and a count that changes each time one does. */
	const [hit, setHit] = useState<{ href: string; line: number; beat: number }>();
	const stageRef = useRef<HTMLDivElement>(null);
	const item = items.find((entry) => entry.href === href) ?? items[0];

	useEffect(() => {
		const stage = stageRef.current;
		if (!stage) return;
		const load = new IntersectionObserver(([entry]) => entry.isIntersecting && setNear(true), {
			rootMargin: '800px 0px',
		});
		const play = new IntersectionObserver(([entry]) => entry.isIntersecting && setSeen(true), { threshold: 0.6 });
		load.observe(stage);
		play.observe(stage);
		return () => {
			load.disconnect();
			play.disconnect();
		};
	}, []);

	const show = (next: string) => {
		setPicked(next);
		startTransition(() => {
			setHref(next);
			setHit(undefined);
			setVisited((list) => (list.includes(next) ? list : [...list, next]));
		});
	};

	// A scene can log after the reader has moved on to another entry, so each line belongs to the entry that logged it.
	const onLog = useCallback((from: string, text: string) => {
		const line = lineFor(items.find((entry) => entry.href === from)?.code ?? '', text);
		if (line !== undefined) setHit((last) => ({ href: from, line, beat: (last?.beat ?? 0) + 1 }));
	}, []);
	const shownHit = hit?.href === item.href ? hit : undefined;

	return (
		<section aria-labelledby="apis-title" className="wrap block" id="apis">
			<div className="head">
				<div>
					<p className="eyebrow">macOS and Windows</p>
					<h2 id="apis-title">Explore desktop APIs</h2>
				</div>
				<p>
					Try an API in the macOS demo. In shared code, guard desktop calls and native controls with{' '}
					<code>isDesktopSupported()</code>, and macOS-only calls with <code>isMacOS()</code>.
				</p>
			</div>
			<div className="api">
				<div className="api-stage" ref={stageRef}>
					{near ? (
						// One boundary for every scene: choosing another keeps the current one up until the next has loaded.
						<Suspense fallback={<ScenePlaceholder />}>
							{visited.map((entry) => (
								<SceneFrame active={entry === href} autoPlay={seen} href={entry} key={entry} onLog={onLog} />
							))}
						</Suspense>
					) : (
						<ScenePlaceholder />
					)}
				</div>
				<div className="api-side">
					<label className="api-pick">
						Desktop API
						<select onChange={(event) => show(event.currentTarget.value)} value={picked}>
							{apiGroups.map((group) => (
								<optgroup key={group.group} label={group.group}>
									{group.items.map((entry) => (
										<option key={entry.href} value={entry.href}>
											{entry.name}
										</option>
									))}
								</optgroup>
							))}
						</select>
					</label>
					<div aria-live="polite" className="api-detail">
						<div className="api-title">
							<h3>{item.name}</h3>
							<Link className="textlink" to={item.href}>
								Read the guide
							</Link>
						</div>
						<p>{item.what}</p>
						<code className="file">{`import { ${item.imports} } from '${item.from ?? 'nitro-ui-desktop'}'`}</code>
						<pre className="code api-code">
							<CodeLines beat={shownHit?.beat} hit={shownHit?.line} source={item.code} />
						</pre>
					</div>
				</div>
			</div>
			<p className="controls-line">
				You can also use AppKit controls on macOS and WinUI 3 controls on Windows as React components, from{' '}
				<code>Button</code> and <code>Slider</code> to <code>DatePicker</code>, <code>SourceList</code> and{' '}
				<code>WindowToolbar</code>.{' '}
				<Link className="textlink" params={{ _splat: 'controls' }} to="/docs/$">
					See all controls
				</Link>{' '}
				or{' '}
				<a className="textlink" href={repositoryUrl + '/blob/main/packages/nitro-ui-desktop/PARITY.md'}>
					compare desktop API support
				</a>
			</p>
		</section>
	);
}
