import { hues, layersByKey, platforms, targets, views } from './data';
import { captureFrames } from './skylog';

import type { LayerKey, TargetKey } from './data';
import type { Desktop } from './explorer';
import type { SkylogState } from './skylog';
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
	/** The desktop on the stage: its row is the one that matches the picture. */
	readonly desktop: Desktop;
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
export function CodePanel({ app, onApp, onPreview, onPin, shown, desktop }: CodePanelProps) {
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
					<span className="at">subtitle</span>={str(subtitle)} /&gt;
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
					<Attr name="dataSource">{expr('tonight')}</Attr> /&gt;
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
					<Tag name="SegmentedControl" />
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

	const layer = shown ? layersByKey[shown] : undefined;
	return (
		<div className="code-panel" style={shown ? { '--hue': hues[shown] } : undefined}>
			<div className="code-head">
				<span className="file-name">Skylog.tsx</span>
				<span className="code-tip">
					<i aria-hidden="true" /> live values: click to change the app
				</span>
			</div>
			<pre onMouseLeave={() => onPreview(undefined)}>
				<code>
					{lines.map((line, index) => (
						// A line is a pointer target only: the same parts are reachable by keyboard as tags and steps.
						<span
							className={line.key === shown ? 'line on' : 'line'}
							key={index}
							onClick={() => onPin(line.key)}
							onFocus={() => onPreview(line.key)}
							onMouseEnter={() => onPreview(line.key)}
							style={{ '--hue': hues[line.key], paddingLeft: `${line.depth * 2}ch` }}
						>
							{line.code}
						</span>
					))}
				</code>
			</pre>
			{/* The rows keep their height with nothing picked, so the panel doesn't jump when a line is pointed at. */}
			<div aria-live="polite" className={layer ? 'per-box' : 'per-box empty'}>
				<dl className="per">
					{platforms.map((platform) => {
						const becomes = layer?.[platform.key];
						const onStage = platform.key === 'ios' || platform.key === desktop;
						return (
							<div className={onStage ? undefined : 'off-stage'} key={platform.key}>
								<dt>{platform.name}</dt>
								<dd className={becomes?.kind}>{becomes?.text ?? '\u00A0'}</dd>
							</div>
						);
					})}
				</dl>
				{layer ? null : <p className="per-hint">Point at a line to see the native view it becomes.</p>}
			</div>
		</div>
	);
}
