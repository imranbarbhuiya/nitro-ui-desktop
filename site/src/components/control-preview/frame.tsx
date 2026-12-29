import { createContext, Fragment, use, useCallback, useState } from 'react';

import { controlCapture } from './capture';

import type { CSSProperties, ReactNode } from 'react';

/** The control guide a preview is on, like `button`: the key of its real capture, when there is one. */
export const PreviewNameContext = createContext<string | undefined>(undefined);

/** Draws only the control, without its knobs, code or calls, and ignores input: a thumbnail for the gallery. */
export const PreviewThumbContext = createContext(false);

export const controlSizes = ['mini', 'small', 'regular', 'large'] as const;
export type ControlSize = (typeof controlSizes)[number];

/** Colors offered for `tintColor`, as the hex strings an app would pass. */
export const tintSwatches = ['#ff375f', '#30d158', '#ff9f0a', '#bf5af2'] as const;

type Value = string | number | boolean | number[] | string[] | undefined;
/** A preview's props: every value is one the knobs and the code know how to show. */
type Props<P> = { [K in keyof P]: Value };

/** One control in the knobs panel, editing one prop. */
export type Knob<P extends Props<P>> = { prop: keyof P & string } & (
	| { kind: 'enum'; options: readonly string[]; optional?: boolean }
	| { kind: 'boolean' }
	| { kind: 'number'; min: number; max: number; step: number }
	| { kind: 'text' }
	| { kind: 'color' }
);

/** A call the control made, with a note for an argument that is hard to read, like a timestamp. */
interface PreviewEvent {
	call: string;
	note?: string;
}

/** Explains a call's arguments. Define it outside the component, so it stays the same function. */
type EventNote = (name: string, args: unknown[]) => string | undefined;

export interface PreviewState<P extends Props<P>> {
	props: P;
	set: (patch: Partial<P>) => void;
	events: PreviewEvent[];
	/** Records a callback the control called, the way the app would receive it. */
	emit: (name: string, ...args: unknown[]) => void;
}

/** How many calls the log keeps; its height is reserved for this many, so a call never moves the page. */
const shownEvents = 4;

export function usePreview<P extends Props<P>>(initial: P, note?: EventNote): PreviewState<P> {
	const [props, setProps] = useState(initial);
	const [events, setEvents] = useState<PreviewEvent[]>([]);
	const set = useCallback((patch: Partial<P>) => setProps((current) => ({ ...current, ...patch })), []);
	const emit = useCallback(
		(name: string, ...args: unknown[]) => {
			const call = `${name}(${args.map((arg) => (arg === undefined ? 'undefined' : JSON.stringify(arg))).join(', ')})`;
			setEvents((current) => [{ call, note: note?.(name, args) }, ...current].slice(0, shownEvents));
		},
		[note],
	);
	return { props, set, events, emit };
}

interface FrameProps<P extends Props<P>> {
	readonly component: string;
	readonly state: PreviewState<P>;
	readonly knobs: Knob<P>[];
	/** The component's own defaults; props equal to them are left out of the code. */
	readonly defaults: Partial<P>;
	/** Props shown before the knob props, already written as code, like `segments={segments}`. */
	readonly fixed?: string[];
	/** Callbacks shown after the props, like `{ onPress: 'save' }`. */
	readonly handlers?: Record<string, string>;
	/** Leaves props out of the code that don't apply, like `pressed` on a button that isn't a toggle. */
	readonly omit?: (keyof P & string)[];
	/** Code shown above the element, such as the array a fixed prop names. */
	readonly preamble?: string;
	/** `wide` gives the drawing the full width, for a window or a sidebar; the knobs go under it. */
	readonly layout?: 'split' | 'wide';
	readonly stageStyle?: CSSProperties;
	readonly children: ReactNode;
}

/** The stage with the drawn control, the knobs that edit its props, the calls it made, and the code for them. */
export function PreviewFrame<P extends Props<P>>({
	component,
	state,
	knobs,
	defaults,
	fixed = [],
	handlers = {},
	omit = [],
	preamble,
	layout = 'split',
	stageStyle,
	children,
}: FrameProps<P>) {
	const thumb = use(PreviewThumbContext);
	const capture = controlCapture(use(PreviewNameContext));
	if (thumb) {
		return (
			<div aria-hidden className="cp cp-thumb" inert>
				<div className="cp-stage">{children}</div>
			</div>
		);
	}

	const { props, set, events } = state;
	// A long list of knobs is taller than the drawing needs to be, so the call log goes under the drawing instead.
	const callsUnderStage = layout === 'split' && knobs.length >= 6;
	const names = Object.keys(props) as (keyof P & string)[];
	const shown = names.filter(
		(name) => !omit.includes(name) && props[name] !== undefined && !sameValue(props[name], defaults[name]),
	);

	return (
		<figure className={`cp cp-${layout}${callsUnderStage ? ' cp-calls-left' : ''} not-prose`}>
			{capture ? (
				<figure className="cp-capture">
					{/* One of the two is hidden by the theme, so both carry the description. */}
					{(['light', 'dark'] as const).map((theme) => (
						<img
							alt={`The ${component} control in a Mac app`}
							className={`cp-capture-${theme}`}
							height={capture.height}
							key={theme}
							src={capture[theme]}
							width={capture.width}
						/>
					))}
					<figcaption>{`The real AppKit control, captured from nitro-ui-macos ${capture.version} on macOS ${capture.macOS}`}</figcaption>
				</figure>
			) : null}
			<div className="cp-stage" style={stageStyle}>
				{children}
			</div>
			<div className="cp-knobs">
				{knobs.map((knob) => (
					<KnobRow key={knob.prop} knob={knob} set={set} value={props[knob.prop]} />
				))}
			</div>
			<div aria-live="polite" className="cp-events">
				<span className="cp-events-title">Calls</span>
				{events.length === 0 ? (
					<span className="cp-events-empty">Use the control to see its callbacks.</span>
				) : (
					events.map((event, index) => (
						<span className="cp-event" key={`${events.length - index}-${event.call}`}>
							<code>{event.call}</code>
							{event.note ? <span className="cp-event-note">{event.note}</span> : null}
						</span>
					))
				)}
			</div>
			{/* Focusable, so the code can be scrolled with the keyboard when a line is longer than the box. */}
			<pre aria-label={`Code for this ${component}`} className="cp-code" tabIndex={0}>
				<code>
					{preamble ? <span className="cp-t-plain">{`${preamble}\n\n`}</span> : null}
					<JsxCode
						attributes={[
							...fixed.map((code) => {
								const [name = code, rest = ''] = code.split(/=(.*)/s);
								return { name, value: <>={rest}</> };
							}),
							...shown.map((name) => ({ name, value: attributeValue(props[name]) })),
							...Object.entries(handlers).map(([name, handler]) => ({ name, value: <>={`{${handler}}`}</> })),
						]}
						component={component}
					/>
				</code>
			</pre>
			<figcaption className="cp-caption">
				Drawn in the browser to try the props. In an app, this is the real AppKit control.
			</figcaption>
		</figure>
	);
}

function attributeValue(value: Value): ReactNode {
	if (value === true) return null;
	if (typeof value === 'string') {
		const string = <span className="cp-t-string">{JSON.stringify(value)}</span>;
		// A quoted JSX attribute has no backslash escapes and decodes HTML entities, so such text goes in braces.
		return /["\\&]/.test(value) ? (
			<>
				={'{'}
				{string}
				{'}'}
			</>
		) : (
			<>={string}</>
		);
	}
	const literal = Array.isArray(value)
		? `[${value.map((item) => (typeof item === 'string' ? `'${item}'` : String(item))).join(', ')}]`
		: String(value);
	return (
		<>
			={'{'}
			<span className="cp-t-number">{literal}</span>
			{'}'}
		</>
	);
}

function sameValue(a: Value, b: Value) {
	return Array.isArray(a) && Array.isArray(b) ? a.join(',') === b.join(',') : a === b;
}

/** The element with one attribute per line, or on one line when it has none. */
function JsxCode({
	component,
	attributes,
}: {
	readonly component: string;
	readonly attributes: { name: string; value: ReactNode }[];
}) {
	return (
		<>
			{'<'}
			<span className="cp-t-tag">{component}</span>
			{attributes.map(({ name, value }) => (
				<span key={name}>
					{'\n  '}
					<span className="cp-t-attr">{name}</span>
					{value}
				</span>
			))}
			{attributes.length === 0 ? ' />' : '\n/>'}
		</>
	);
}

function KnobRow<P extends Props<P>>({
	knob,
	value,
	set,
}: {
	readonly knob: Knob<P>;
	readonly value: Value;
	readonly set: (patch: Partial<P>) => void;
}) {
	// A knob edits exactly the prop it names, so the patch has that prop's type.
	const update = (next: Value) => set({ [knob.prop]: next } as Partial<P>);
	const id = `cp-${knob.prop}`;

	let control: ReactNode;
	switch (knob.kind) {
		case 'enum': {
			const options = knob.optional ? ['', ...knob.options] : knob.options;
			control =
				options.length <= 4 && options.every((option) => option.length <= 12) ? (
					<div aria-labelledby={id} className="cp-choice" role="radiogroup">
						{options.map((option) => (
							<button
								aria-checked={(value ?? '') === option}
								key={option}
								onClick={() => update(option === '' ? undefined : option)}
								role="radio"
								type="button"
							>
								{option === '' ? 'None' : option}
							</button>
						))}
					</div>
				) : (
					<select
						aria-labelledby={id}
						onChange={(event) => update(event.target.value === '' ? undefined : event.target.value)}
						value={typeof value === 'string' ? value : ''}
					>
						{options.map((option) => (
							<option key={option} value={option}>
								{option === '' ? 'None' : option}
							</option>
						))}
					</select>
				);
			break;
		}
		case 'boolean':
			control = (
				<button
					aria-checked={value === true}
					aria-labelledby={id}
					className="cp-toggle"
					onClick={() => update(value !== true)}
					role="switch"
					type="button"
				>
					<span />
				</button>
			);
			break;
		case 'number':
			control = (
				<span className="cp-number">
					<input
						aria-labelledby={id}
						max={knob.max}
						min={knob.min}
						onChange={(event) => update(Number(event.target.value))}
						step={knob.step}
						type="range"
						value={typeof value === 'number' ? value : knob.min}
					/>
					<output>{typeof value === 'number' ? Number(value.toFixed(2)) : ''}</output>
				</span>
			);
			break;
		case 'text':
			control = (
				<input
					aria-labelledby={id}
					className="cp-text"
					onChange={(event) => update(event.target.value)}
					type="text"
					value={typeof value === 'string' ? value : ''}
				/>
			);
			break;
		case 'color':
			control = (
				<div aria-labelledby={id} className="cp-swatches" role="radiogroup">
					<button aria-checked={value === undefined} onClick={() => update(undefined)} role="radio" type="button">
						None
					</button>
					{tintSwatches.map((swatch) => (
						<button
							aria-checked={value === swatch}
							aria-label={swatch}
							className="cp-swatch"
							key={swatch}
							onClick={() => update(swatch)}
							role="radio"
							style={{ background: swatch }}
							type="button"
						/>
					))}
				</div>
			);
			break;
	}

	return (
		<div className="cp-knob">
			{/* A long name wraps between its words rather than being cut off. */}
			<code className="cp-knob-name" id={id}>
				{knob.prop.split(/(?=[A-Z])/).map((word, index) => (
					<Fragment key={index}>
						{index > 0 ? <wbr /> : null}
						{word}
					</Fragment>
				))}
			</code>
			{control}
		</div>
	);
}
