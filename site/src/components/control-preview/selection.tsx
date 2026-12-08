import { controlSizes, PreviewFrame, usePreview } from './frame';
import { cx, SfSymbol } from './mac';

import type { ControlSize, Knob } from './frame';
import type { CSSProperties } from 'react';

const buttonVariants = ['push', 'default', 'destructive', 'borderless', 'inline', 'glass'] as const;

function tint(color: string | undefined) {
	return color ? ({ '--tint': color } as CSSProperties) : undefined;
}

interface ButtonState {
	title: string;
	symbolName: string | undefined;
	variant: (typeof buttonVariants)[number];
	role: 'normal' | 'toggle';
	pressed: boolean;
	disabled: boolean;
	size: ControlSize;
	tintColor: string | undefined;
}

export function ButtonPreview() {
	const state = usePreview<ButtonState>({
		title: 'Save',
		symbolName: undefined,
		variant: 'push',
		role: 'normal',
		pressed: false,
		disabled: false,
		size: 'regular',
		tintColor: undefined,
	});
	const { props, set, emit } = state;
	const toggle = props.role === 'toggle';
	const knobs: Knob<ButtonState>[] = [
		{ prop: 'title', kind: 'text' },
		{ prop: 'symbolName', kind: 'enum', options: ['square.and.pencil', 'pin', 'trash'], optional: true },
		{ prop: 'variant', kind: 'enum', options: buttonVariants },
		{ prop: 'role', kind: 'enum', options: ['normal', 'toggle'] },
		{ prop: 'pressed', kind: 'boolean' },
		{ prop: 'disabled', kind: 'boolean' },
		{ prop: 'size', kind: 'enum', options: controlSizes },
		{ prop: 'tintColor', kind: 'color' },
	];

	return (
		<PreviewFrame
			component="Button"
			defaults={{ title: '', variant: 'push', role: 'normal', pressed: false, disabled: false, size: 'regular' }}
			handlers={toggle ? { onPressedChange: 'setPressed', onPress: 'save' } : { onPress: 'save' }}
			knobs={knobs}
			omit={toggle ? [] : ['pressed']}
			state={state}
		>
			<button
				aria-pressed={toggle ? props.pressed : undefined}
				className={cx(
					'mac-button',
					`mac-${props.size}`,
					`mac-button-${props.variant}`,
					toggle && props.pressed && 'is-on',
					props.tintColor && 'is-tinted',
				)}
				disabled={props.disabled}
				onClick={() => {
					if (toggle) {
						emit('onPressedChange', !props.pressed);
						set({ pressed: !props.pressed });
					}
					emit('onPress');
				}}
				style={tint(props.tintColor)}
				type="button"
			>
				{props.symbolName ? <SfSymbol name={props.symbolName} /> : null}
				{props.title ? <span>{props.title}</span> : null}
			</button>
		</PreviewFrame>
	);
}

const segments = [
	{ id: 'list', label: 'List', symbolName: 'list.bullet' },
	{ id: 'grid', label: 'Grid', symbolName: 'square.grid.2x2' },
	{ id: 'map', label: 'Map', symbolName: 'map' },
];

interface SegmentedState {
	selectedIndex: number;
	selectedIndices: number[];
	trackingMode: 'selectOne' | 'selectAny' | 'momentary';
	disabled: boolean;
	size: ControlSize;
	tintColor: string | undefined;
}

export function SegmentedControlPreview() {
	const state = usePreview<SegmentedState>({
		selectedIndex: 0,
		selectedIndices: [],
		trackingMode: 'selectOne',
		disabled: false,
		size: 'regular',
		tintColor: undefined,
	});
	const { props, set, emit } = state;
	const knobs: Knob<SegmentedState>[] = [
		{ prop: 'trackingMode', kind: 'enum', options: ['selectOne', 'selectAny', 'momentary'] },
		{ prop: 'disabled', kind: 'boolean' },
		{ prop: 'size', kind: 'enum', options: controlSizes },
		{ prop: 'tintColor', kind: 'color' },
	];
	const isSelected = (index: number) =>
		props.trackingMode === 'selectOne'
			? props.selectedIndex === index
			: props.trackingMode === 'selectAny' && props.selectedIndices.includes(index);

	return (
		<PreviewFrame
			component="SegmentedControl"
			defaults={{ selectedIndex: -1, selectedIndices: [], trackingMode: 'selectOne', disabled: false, size: 'regular' }}
			fixed={['segments={segments}']}
			handlers={
				props.trackingMode === 'selectAny'
					? { onSelect: 'onSelect', onSelectedIndicesChange: 'setSelectedIndices' }
					: { onSelect: props.trackingMode === 'momentary' ? 'runAction' : 'setSelectedIndex' }
			}
			knobs={knobs}
			omit={
				props.trackingMode === 'selectOne'
					? ['selectedIndices']
					: props.trackingMode === 'selectAny'
						? ['selectedIndex']
						: ['selectedIndex', 'selectedIndices']
			}
			preamble={`const segments = [\n${segments.map((segment) => `  { id: '${segment.id}', label: '${segment.label}', symbolName: '${segment.symbolName}' },`).join('\n')}\n]`}
			state={state}
		>
			<div
				aria-disabled={props.disabled}
				className={cx('mac-segmented', `mac-${props.size}`, `mac-segmented-${props.trackingMode}`)}
				role="group"
				style={tint(props.tintColor)}
			>
				{segments.map((segment, index) => (
					<button
						aria-pressed={props.trackingMode === 'momentary' ? undefined : isSelected(index)}
						className={cx('mac-segment', isSelected(index) && 'is-selected')}
						disabled={props.disabled}
						key={segment.id}
						onClick={() => {
							if (props.trackingMode === 'selectAny') {
								const next = props.selectedIndices.includes(index)
									? props.selectedIndices.filter((other) => other !== index)
									: [...props.selectedIndices, index].toSorted((a, b) => a - b);
								emit('onSelectedIndicesChange', next);
								set({ selectedIndices: next });
							} else if (props.trackingMode === 'selectOne') set({ selectedIndex: index });
							emit('onSelect', index, segment.id);
						}}
						type="button"
					>
						<SfSymbol name={segment.symbolName} />
						{segment.label}
					</button>
				))}
			</div>
		</PreviewFrame>
	);
}

export function SwitchPreview() {
	const state = usePreview<{ value: boolean; disabled: boolean; size: ControlSize }>({
		value: true,
		disabled: false,
		size: 'regular',
	});
	const { props, set, emit } = state;

	return (
		<PreviewFrame
			component="Switch"
			defaults={{ disabled: false, size: 'regular' }}
			fixed={['accessibilityLabel="Sync notes with iCloud"']}
			handlers={{ onValueChange: 'setSync' }}
			knobs={[
				{ prop: 'value', kind: 'boolean' },
				{ prop: 'disabled', kind: 'boolean' },
				{ prop: 'size', kind: 'enum', options: controlSizes },
			]}
			state={state}
		>
			<div className="mac-row">
				<span className="mac-label">Sync notes with iCloud</span>
				<button
					aria-checked={props.value}
					aria-label="Sync notes with iCloud"
					className={cx('mac-switch', `mac-${props.size}`)}
					disabled={props.disabled}
					onClick={() => {
						emit('onValueChange', !props.value);
						set({ value: !props.value });
					}}
					role="switch"
					type="button"
				>
					<span />
				</button>
			</div>
		</PreviewFrame>
	);
}

export function CheckboxPreview() {
	const state = usePreview<{
		label: string;
		checked: boolean;
		mixed: boolean;
		disabled: boolean;
		size: ControlSize;
		tintColor: string | undefined;
	}>({
		label: 'Include images',
		checked: true,
		mixed: false,
		disabled: false,
		size: 'regular',
		tintColor: undefined,
	});
	const { props, set, emit } = state;

	return (
		<PreviewFrame
			component="Checkbox"
			defaults={{ mixed: false, disabled: false, size: 'regular' }}
			handlers={{ onChange: 'setChecked' }}
			knobs={[
				{ prop: 'label', kind: 'text' },
				{ prop: 'checked', kind: 'boolean' },
				{ prop: 'mixed', kind: 'boolean' },
				{ prop: 'disabled', kind: 'boolean' },
				{ prop: 'size', kind: 'enum', options: controlSizes },
				{ prop: 'tintColor', kind: 'color' },
			]}
			state={state}
		>
			<button
				aria-checked={props.mixed ? 'mixed' : props.checked}
				className={cx('mac-check', `mac-${props.size}`, props.tintColor && 'is-tinted')}
				disabled={props.disabled}
				onClick={() => {
					// AppKit moves a mixed box to on. The preview accepts the proposal and clears `mixed`, as an app would.
					const next = props.mixed || !props.checked;
					emit('onChange', next);
					set({ checked: next, mixed: false });
				}}
				role="checkbox"
				style={tint(props.tintColor)}
				type="button"
			>
				<span className="mac-check-box">
					{props.mixed ? <i className="mac-dash" /> : props.checked ? <Tick /> : null}
				</span>
				{props.label}
			</button>
		</PreviewFrame>
	);
}

function Tick() {
	return (
		<svg aria-hidden className="mac-tick" viewBox="0 0 12 12">
			<path
				d="M2.5 6.4 5 8.8l4.6-5.6"
				fill="none"
				stroke="currentColor"
				strokeLinecap="round"
				strokeLinejoin="round"
				strokeWidth="1.8"
			/>
		</svg>
	);
}

const radioOptions = [
	{ id: 'auto', label: 'Match system' },
	{ id: 'light', label: 'Light' },
	{ id: 'dark', label: 'Dark' },
];

export function RadioGroupPreview() {
	const state = usePreview<{
		selectedId: string | undefined;
		orientation: 'vertical' | 'horizontal';
		spacing: number;
		disabled: boolean;
		size: ControlSize;
		tintColor: string | undefined;
	}>({
		selectedId: 'auto',
		orientation: 'vertical',
		spacing: 6,
		disabled: false,
		size: 'regular',
		tintColor: undefined,
	});
	const { props, set, emit } = state;

	return (
		<PreviewFrame
			component="RadioGroup"
			defaults={{ orientation: 'vertical', spacing: 6, disabled: false, size: 'regular' }}
			fixed={['options={options}']}
			handlers={{ onSelect: 'setAppearance' }}
			knobs={[
				{ prop: 'orientation', kind: 'enum', options: ['vertical', 'horizontal'] },
				{ prop: 'spacing', kind: 'number', min: 0, max: 24, step: 1 },
				{ prop: 'disabled', kind: 'boolean' },
				{ prop: 'size', kind: 'enum', options: controlSizes },
				{ prop: 'tintColor', kind: 'color' },
			]}
			preamble={`const options = [\n${radioOptions.map((option) => `  { id: '${option.id}', label: '${option.label}' },`).join('\n')}\n]`}
			state={state}
		>
			<div
				className={cx('mac-radios', `mac-${props.size}`, props.orientation === 'horizontal' && 'is-row')}
				role="radiogroup"
				style={{ ...tint(props.tintColor), gap: props.spacing }}
			>
				{radioOptions.map((option) => (
					<button
						aria-checked={props.selectedId === option.id}
						className="mac-radio"
						disabled={props.disabled}
						key={option.id}
						onClick={() => {
							emit('onSelect', option.id);
							set({ selectedId: option.id });
						}}
						role="radio"
						type="button"
					>
						<span className="mac-radio-dot" />
						{option.label}
					</button>
				))}
			</div>
		</PreviewFrame>
	);
}
