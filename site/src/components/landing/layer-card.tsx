import { Link } from '@tanstack/react-router';

import { hues, layersByKey } from './data';
import { Code } from './highlight';
import { Inline, listOf } from './inline';

import type { LayerKey } from './data';

/** What the selected part of Skylog is, and what it becomes on each platform. */
export function LayerCard({
	selected,
	onStep,
}: {
	readonly selected: LayerKey;
	readonly onStep: (delta: number) => void;
}) {
	const layer = layersByKey[selected];
	const own = layer.own ?? [];
	return (
		<aside aria-label="Selected part" aria-live="polite" className="card" style={{ '--hue': hues[selected] }}>
			<h2 className={layer.plain ? 'plain' : undefined}>
				<i />
				<span>{layer.name}</span>
			</h2>
			<p className="from">
				<Inline text={layer.from} />
			</p>
			<pre>
				<Code own={own} source={layer.code} />
			</pre>
			{own.length > 0 ? (
				<p className="own">
					<Inline
						text={`${listOf(own)} ${own.length === 1 ? 'is' : 'are'} Skylog’s own ${own.length === 1 ? 'component' : 'components'}.`}
					/>
				</p>
			) : null}
			<dl className="per">
				<div>
					<dt>macOS</dt>
					<dd className={layer.mac.kind}>{layer.mac.text}</dd>
				</div>
				<div>
					<dt>iOS</dt>
					<dd className={layer.ios.kind}>{layer.ios.text}</dd>
				</div>
				<div className="planned">
					<dt>Windows</dt>
					<dd>Planned</dd>
				</div>
			</dl>
			<p className="note">
				<Inline text={layer.note} />
			</p>
			<div className="card-foot">
				<Link to={layer.href}>Read the guide</Link>
				<div className="step">
					<button aria-label="Previous part" onClick={() => onStep(-1)} type="button">
						Previous
					</button>
					<button aria-label="Next part" onClick={() => onStep(1)} type="button">
						Next
					</button>
				</div>
			</div>
		</aside>
	);
}
