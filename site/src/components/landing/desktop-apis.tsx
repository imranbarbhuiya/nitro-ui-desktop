import { Link } from '@tanstack/react-router';
import { useState } from 'react';

import { apiGroups } from './data';
import { Code } from './highlight';
import { SceneFrame } from './scenes/frame';

import type { KeyboardEvent } from 'react';

export function DesktopApis() {
	const [groupIndex, setGroupIndex] = useState(0);
	const [itemIndex, setItemIndex] = useState(0);
	const group = apiGroups[groupIndex];
	const item = group.items[itemIndex] ?? group.items[0];

	const showGroup = (index: number) => {
		setGroupIndex(index);
		setItemIndex(0);
	};
	const onTabKey = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
		if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return;
		const next = (index + (event.key === 'ArrowRight' ? 1 : apiGroups.length - 1)) % apiGroups.length;
		showGroup(next);
		event.currentTarget.parentElement?.querySelectorAll('button')[next]?.focus();
	};

	return (
		<section aria-labelledby="apis-title" className="wrap block" id="apis">
			<div className="head">
				<h2 id="apis-title">What a desktop app needs beyond views</h2>
				<p>
					<code>nitro-ui-desktop</code> is safe to import in shared code. Guard calls with{' '}
					<code>isDesktopSupported()</code> and they never run on iOS or Android.
				</p>
			</div>
			<div aria-label="Desktop API groups" className="tabs-row" role="tablist">
				{apiGroups.map((entry, index) => (
					<button
						aria-controls="api-panel"
						aria-selected={index === groupIndex}
						id={`api-tab-${index}`}
						key={entry.group}
						onClick={() => showGroup(index)}
						onKeyDown={(event) => onTabKey(event, index)}
						role="tab"
						tabIndex={index === groupIndex ? 0 : -1}
						type="button"
					>
						{entry.group}
					</button>
				))}
			</div>
			<div aria-labelledby={`api-tab-${groupIndex}`} className="api-panel" id="api-panel" role="tabpanel">
				<ul className="api-list">
					{group.items.map((entry, index) => (
						<li key={entry.name}>
							<button aria-pressed={entry === item} onClick={() => setItemIndex(index)} type="button">
								<b>{entry.name}</b>
								<span>{entry.what}</span>
							</button>
						</li>
					))}
				</ul>
				<div className="api-code">
					<SceneFrame href={item.href} key={item.href} />
					<div className="file">
						<code>{`import { ${item.imports} } from 'nitro-ui-desktop'`}</code>
						<Link className="textlink" to={item.href}>
							Read the guide
						</Link>
					</div>
					<pre className="code">
						<Code source={item.code} />
					</pre>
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
