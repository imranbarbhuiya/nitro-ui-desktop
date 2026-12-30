import { Link } from '@tanstack/react-router';
import { ChevronDown, ChevronLeft, ChevronRight, CodeXml, ArrowUpRight } from 'lucide-react';

import { layers, layersByKey, platforms, targets, views } from './data';
import { Code } from './highlight';
import { Inline } from './inline';
import { captureFrames } from './skylog';

import type { LayerKey, TargetKey } from './data';
import type { SkylogState } from './skylog';
import type { Device } from '@/lib/devices';
import type { Dispatch, ReactNode, SetStateAction } from 'react';

const order = Object.keys(targets) as TargetKey[];

interface CodePanelProps {
	readonly app: SkylogState;
	readonly onApp: Dispatch<SetStateAction<SkylogState>>;
	/** The part the reader points at; `undefined` once the pointer leaves. */
	readonly onPreview: (key: LayerKey | undefined) => void;
	/** The part the reader clicked: it stays lit after the pointer leaves. */
	readonly onPin: (key: LayerKey) => void;
	/** The part whose native views the panel names, if any. */
	readonly shown?: LayerKey;
	readonly device: Device;
	readonly snippet?: LayerKey;
	readonly onSource: (key?: LayerKey) => void;
}

function Tag({ name, own, close }: { readonly name: string; readonly own?: boolean; readonly close?: boolean }) {
	return (
		<>
			{close ? '</' : '<'}
			<span className={own ? 'tg own' : 'tg'}>{name}</span>
		</>
	);
}

function Attr({ name, children }: { readonly name: string; readonly children: ReactNode }) {
	return (
		<>
			{' '}
			<span className="at">{name}</span>={children}
		</>
	);
}

const str = (value: string) => <span className="s">&quot;{value}&quot;</span>;
const expr = (value: string) => <>{`{${value}}`}</>;

/** A prop value that is live: it shows what Skylog renders now, and clicking it changes the app. */
function Live({
	label,
	onPress,
	children,
}: {
	readonly label: string;
	readonly onPress: () => void;
	readonly children: ReactNode;
}) {
	return (
		<button
			aria-label={label}
			className="live-prop"
			onClick={(event) => {
				// The line under it pins its part on a click; a live value only changes the app.
				event.stopPropagation();
				onPress();
			}}
			type="button"
		>
			{children}
		</button>
	);
}

/**
 * Skylog's screen as JSX, with the props it is rendering right now. Pointing at a line lights up the view it becomes
 * on the stage and names it for each platform; the live values can be clicked to change the app.
 */
export function CodePanel({ app, onApp, onPreview, onPin, shown, device, snippet, onSource }: CodePanelProps) {
	const isDesktop = device === 'mac' || device === 'win';
	const target = targets[app.target];
	const nextTarget = () =>
		onApp((state) => ({ ...state, target: order[(order.indexOf(state.target) + 1) % order.length] }));
	const nextView = () => onApp((state) => ({ ...state, view: (state.view + 1) % views.length }));
	const toggleTracking = () => onApp((state) => ({ ...state, tracking: !state.tracking }));
	const toggleCapture = () =>
		onApp((state) => ({ ...state, capturing: !state.capturing, frame: state.capturing ? 0 : 1 }));
	const subtitle = app.capturing ? `Capturing frame ${app.frame} of ${captureFrames}` : 'Skylog';

	const lines: { key: LayerKey; depth: number; code: ReactNode }[] = [
		{
			key: 'shell',
			depth: 0,
			code: (
				<>
					<Tag name="AdaptiveShell" own />
					&gt;
				</>
			),
		},
		{
			key: 'sidebar',
			depth: 1,
			code: (
				<>
					<Tag name="SourceList" />
					<Attr name="items">{expr('targets')}</Attr>
				</>
			),
		},
		{
			key: 'sidebar',
			depth: 2,
			code: (
				<>
					<span className="at">selectedId</span>=
					<Live label={`selectedId is ${app.target}. Pick the next target.`} onPress={nextTarget}>
						{str(app.target)}
					</Live>
					<Attr name="onSelect">{expr('setTarget')}</Attr> /&gt;
				</>
			),
		},
		{
			key: 'toolbar',
			depth: 1,
			code: (
				<>
					<Tag name="WindowToolbar" />
					<Attr name="title">{str(target.name)}</Attr>
				</>
			),
		},
		{
			key: 'toolbar',
			depth: 2,
			code: (
				<>
					<span className="at">subtitle</span>={str(subtitle)}
				</>
			),
		},
		{
			key: 'toolbar',
			depth: 2,
			code: (
				<>
					{' '}
					<span className="at">items</span>={expr('toolbarItems')} /&gt;
				</>
			),
		},
		{
			key: 'scroll',
			depth: 1,
			code: (
				<>
					<Tag name="ScrollView" />
					<Attr name="layout">{expr('{ flex: 1 }')}</Attr>&gt;
				</>
			),
		},
		{
			key: 'title',
			depth: 2,
			code: (
				<>
					<Tag name="Text" />
					<Attr name="fontSize">
						<span className="n">{'{19}'}</span>
					</Attr>
					&gt;{target.name}
					<Tag close name="Text" />
					&gt;
				</>
			),
		},
		{
			key: 'scroll',
			depth: 2,
			code: (
				<>
					<Tag name="SkyView" own /> <span className="at">view</span>=
					<Live label={`view is ${views[app.view]}. Show the next view.`} onPress={nextView}>
						{str(views[app.view])}
					</Live>{' '}
					/&gt;
				</>
			),
		},
		{
			key: 'list',
			depth: 2,
			code: (
				<>
					<Tag name="List" />
					<Attr name="dataSource">{expr('tonight')}</Attr>
				</>
			),
		},
		{
			key: 'list',
			depth: 3,
			code: (
				<>
					{' '}
					<span className="at">renderers</span>={expr('rows')} /&gt;
				</>
			),
		},
		{
			key: 'scroll',
			depth: 1,
			code: (
				<>
					<Tag close name="ScrollView" />
					&gt;
				</>
			),
		},
		{
			key: 'seg',
			depth: 1,
			code: (
				<>
					<Tag name={isDesktop ? 'SegmentedControl' : 'Pills'} own={!isDesktop} />
					<Attr name="segments">{expr('views')}</Attr>
				</>
			),
		},
		{
			key: 'seg',
			depth: 2,
			code: (
				<>
					<span className="at">selectedIndex</span>=
					<Live label={`selectedIndex is ${app.view}. Select the next segment.`} onPress={nextView}>
						<span className="n">{`{${app.view}}`}</span>
					</Live>{' '}
					/&gt;
				</>
			),
		},
		{
			key: 'switch',
			depth: 1,
			code: (
				<>
					<Tag name="Switch" /> <span className="at">value</span>=
					<Live label={`value is ${app.tracking}. Toggle it.`} onPress={toggleTracking}>
						<span className="k">{`{${app.tracking}}`}</span>
					</Live>{' '}
					/&gt;
				</>
			),
		},
		{
			key: 'button',
			depth: 1,
			code: (
				<>
					<Tag name="ActionButton" own /> <span className="at">title</span>=
					<Live label={app.capturing ? 'Stop the capture.' : 'Start a capture.'} onPress={toggleCapture}>
						{str(app.capturing ? 'Stop capture' : 'Start capture')}
					</Live>{' '}
					/&gt;
				</>
			),
		},
		{
			key: 'shell',
			depth: 0,
			code: (
				<>
					<Tag close name="AdaptiveShell" own />
					&gt;
				</>
			),
		},
	];

	const layer = layersByKey[shown ?? 'list'];
	const platform = platforms.find((entry) => entry.key === device);
	const index = layers.findIndex((item) => item.key === snippet);
	const title = snippet ? layersByKey[snippet].name : 'Skylog.tsx';
	const liveLines = lines.filter((line) => layersByKey[line.key][device].kind !== 'none');
	function step(by: number) {
		const next = (index + 1 + by + layers.length + 1) % (layers.length + 1);
		onSource(next === 0 ? undefined : layers[next - 1].key);
	}

	return (
		<div className="code-panel">
			<div className="code-head">
				<label className="code-menu">
					<CodeXml aria-hidden="true" size={18} />
					<span>{title}</span>
					<ChevronDown aria-hidden="true" size={15} />
					<select
						aria-label="Explore Skylog source"
						onChange={(event) => onSource(layers.find((item) => item.key === event.currentTarget.value)?.key)}
						value={snippet ?? 'live'}
					>
						<option value="live">Skylog.tsx · Live code</option>
						<optgroup label="Components">
							{layers.map((item) => (
								<option key={item.key} value={item.key}>
									{item.name}
								</option>
							))}
						</optgroup>
					</select>
				</label>
				<button aria-label="Previous example" onClick={() => step(-1)} type="button">
					<ChevronLeft size={17} />
				</button>
				<button aria-label="Next example" onClick={() => step(1)} type="button">
					<ChevronRight size={17} />
				</button>
			</div>
			{snippet ? (
				<div className="source-detail" key={snippet}>
					<div className="source-origin">
						<Inline text={layer.from} />
					</div>
					<pre>
						<Code own={layer.own} source={layer.code} />
					</pre>
					<p>
						<Inline text={layer.note} />
					</p>
					<div className="source-links">
						<button onClick={() => onSource()} type="button">
							← Live code
						</button>
						<Link to={layer.href}>
							Read guide <ArrowUpRight size={14} />
						</Link>
					</div>
				</div>
			) : (
				<>
					<div className="source-tip">
						<strong>{platform?.name}</strong> · Click a highlighted value to change the app
					</div>
					<pre onBlur={() => onPreview(undefined)} onMouseLeave={() => onPreview(undefined)}>
						<code>
							{liveLines.map((line, i) => (
								<span
									className={line.key === shown ? 'line on' : 'line'}
									key={i}
									onClick={() => onPin(line.key)}
									onFocus={() => onPreview(line.key)}
									onPointerEnter={(event) => {
										if (event.pointerType === 'mouse') onPreview(line.key);
									}}
									style={{ paddingLeft: `${line.depth * 2}ch` }}
								>
									{line.code}
								</span>
							))}
						</code>
					</pre>
				</>
			)}
			<div className="per-box">
				<div className="per-title">
					<span>Native views</span>
					{snippet ? null : (
						<button onClick={() => onSource(layer.key)} type="button">
							{layer.name} <ArrowUpRight size={14} />
						</button>
					)}
				</div>
				<dl aria-live="polite" className="per">
					{platforms.map((item) => {
						const becomes = layer[item.key];
						return (
							<div key={item.key}>
								<dt>{item.name}</dt>
								<dd className={becomes.kind}>{becomes.text}</dd>
							</div>
						);
					})}
				</dl>
			</div>
		</div>
	);
}
