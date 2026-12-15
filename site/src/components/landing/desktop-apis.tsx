import { Link } from '@tanstack/react-router';
import { Suspense, useCallback, useEffect, useRef, useState, useTransition } from 'react';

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
	/** The line of the example a scene's callback last ran, and a count that changes each time one does. */
	const [hit, setHit] = useState<{ line: number; beat: number }>();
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

	const code = item.code;
	const onLog = useCallback(
		(text: string) => {
			const line = lineFor(code, text);
			if (line !== undefined) setHit((last) => ({ line, beat: (last?.beat ?? 0) + 1 }));
		},
		[code],
	);

	return (
		<section aria-labelledby="apis-title" className="wrap block" id="apis">
			<div className="head">
				<div>
					<p className="eyebrow">Desktop APIs</p>
					<h2 id="apis-title">Desktop APIs on macOS</h2>
				</div>
				<p>
					Window management, menus, the tray, dialogs and global shortcuts are macOS-only. <code>nitro-ui-desktop</code>{' '}
					is safe to import in shared code: guard calls with <code>isDesktopSupported()</code> and they never run on iOS
					or Android.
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
					<div className="api-pick">
						{apiGroups.map((group) => (
							<div aria-label={group.group} key={group.group} role="group">
								<p>{group.group}</p>
								<div>
									{group.items.map((entry) => (
										<button
											aria-pressed={entry.href === picked}
											key={entry.href}
											onClick={() => show(entry.href)}
											type="button"
										>
											{entry.name}
										</button>
									))}
								</div>
							</div>
						))}
					</div>
					<div aria-live="polite" className="api-detail">
						<div className="api-title">
							<h3>{item.name}</h3>
							<Link className="textlink" to={item.href}>
								Read the guide
							</Link>
						</div>
						<p>{item.what}</p>
						<code className="file">{`import { ${item.imports} } from 'nitro-ui-desktop'`}</code>
						<pre className="code api-code">
							<CodeLines beat={hit?.beat} hit={hit?.line} source={item.code} />
						</pre>
					</div>
				</div>
			</div>
			<p className="controls-line">
				It also ships AppKit controls as React components, from <code>Button</code> and <code>Slider</code> to{' '}
				<code>DatePicker</code>, <code>SourceList</code> and <code>WindowToolbar</code>.{' '}
				<Link className="textlink" params={{ _splat: 'controls' }} to="/docs/$">
					See all controls
				</Link>{' '}
				or{' '}
				<Link className="textlink" params={{ _splat: 'parity' }} to="/docs/$">
					check feature parity
				</Link>
			</p>
		</section>
	);
}
