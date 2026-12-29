import { useEffect, useRef, useState } from 'react';

import { controlSizes, PreviewFrame, usePreview } from './frame';
import { cx } from './mac';

import type { ControlSize } from './frame';
import type { PointerEvent as ReactPointerEvent } from 'react';

const sliderRange = { min: 0, max: 100 };

export function SliderPreview() {
	const state = usePreview<{
		value: number;
		tickMarks: number;
		allowsTickMarkValuesOnly: boolean;
		continuous: boolean;
		disabled: boolean;
		size: ControlSize;
		tintColor: string | undefined;
	}>({
		value: 40,
		tickMarks: 0,
		allowsTickMarkValuesOnly: false,
		continuous: true,
		disabled: false,
		size: 'regular',
		tintColor: undefined,
	});
	const { props, set, emit } = state;
	const [dragValue, setDragValue] = useState<number>();
	const track = useRef<HTMLDivElement>(null);
	const shown = dragValue ?? props.value;
	const { min, max } = sliderRange;
	const fraction = (Math.min(max, Math.max(min, shown)) - min) / (max - min);

	const valueAt = (clientX: number) => {
		const rect = track.current?.getBoundingClientRect();
		if (!rect) return props.value;
		const ratio = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
		if (props.allowsTickMarkValuesOnly && props.tickMarks > 1) {
			const step = 1 / (props.tickMarks - 1);
			return min + Math.round(ratio / step) * step * (max - min);
		}
		return min + ratio * (max - min);
	};
	const propose = (next: number) => {
		emit('onValueChange', Number(next.toFixed(2)));
		set({ value: Number(next.toFixed(2)) });
	};
	const move = (event: ReactPointerEvent) => {
		const next = valueAt(event.clientX);
		if (props.continuous) propose(next);
		else setDragValue(next);
	};

	return (
		<PreviewFrame
			component="Slider"
			defaults={{ tickMarks: 0, allowsTickMarkValuesOnly: false, continuous: true, disabled: false, size: 'regular' }}
			handlers={{ onValueChange: 'setValue' }}
			knobs={[
				{ prop: 'value', kind: 'number', min, max, step: 1 },
				{ prop: 'tickMarks', kind: 'number', min: 0, max: 11, step: 1 },
				{ prop: 'allowsTickMarkValuesOnly', kind: 'boolean' },
				{ prop: 'continuous', kind: 'boolean' },
				{ prop: 'disabled', kind: 'boolean' },
				{ prop: 'size', kind: 'enum', options: controlSizes },
				{ prop: 'tintColor', kind: 'color' },
			]}
			state={state}
		>
			<div
				aria-disabled={props.disabled}
				aria-valuemax={max}
				aria-valuemin={min}
				aria-valuenow={Math.round(shown)}
				className={cx('mac-slider', `mac-${props.size}`, props.tickMarks > 1 && 'has-ticks')}
				onKeyDown={(event) => {
					if (props.disabled) return;
					const delta =
						event.key === 'ArrowRight' || event.key === 'ArrowUp'
							? 1
							: event.key === 'ArrowLeft' || event.key === 'ArrowDown'
								? -1
								: 0;
					if (delta === 0) return;
					event.preventDefault();
					const step = props.allowsTickMarkValuesOnly && props.tickMarks > 1 ? (max - min) / (props.tickMarks - 1) : 1;
					propose(Math.min(max, Math.max(min, props.value + delta * step)));
				}}
				onPointerDown={(event) => {
					if (props.disabled) return;
					event.currentTarget.setPointerCapture(event.pointerId);
					move(event);
				}}
				onPointerMove={(event) => {
					if (event.currentTarget.hasPointerCapture(event.pointerId)) move(event);
				}}
				onPointerUp={(event) => {
					if (dragValue !== undefined) propose(valueAt(event.clientX));
					setDragValue(undefined);
				}}
				role="slider"
				style={{ '--fraction': fraction, ...(props.tintColor ? { '--tint': props.tintColor } : {}) }}
				tabIndex={props.disabled ? -1 : 0}
			>
				<div className="mac-slider-track" ref={track}>
					<div className="mac-slider-fill" />
					<div className="mac-slider-knob" />
				</div>
				{props.tickMarks > 1 ? (
					<div className="mac-slider-ticks">
						{Array.from({ length: props.tickMarks }, (_, index) => (
							<i key={index} style={{ left: `${(index / (props.tickMarks - 1)) * 100}%` }} />
						))}
					</div>
				) : null}
			</div>
		</PreviewFrame>
	);
}

const stepperRange = { min: 0, max: 10 };

export function StepperPreview() {
	const state = usePreview<{
		value: number;
		step: number;
		wraps: boolean;
		autorepeat: boolean;
		disabled: boolean;
		size: ControlSize;
	}>({
		value: 1,
		step: 1,
		wraps: false,
		autorepeat: true,
		disabled: false,
		size: 'regular',
	});
	const { props, set, emit } = state;
	const latest = useRef(props);
	useEffect(() => {
		latest.current = props;
	}, [props]);
	const timer = useRef<ReturnType<typeof setTimeout>>(undefined);

	const stepBy = (direction: 1 | -1) => {
		const { value, step, wraps } = latest.current;
		const { min, max } = stepperRange;
		let next = Number((value + direction * step).toFixed(4));
		if (next > max) next = wraps ? min : max;
		if (next < min) next = wraps ? max : min;
		emit('onValueChange', next);
		set({ value: next });
	};
	const stop = () => clearTimeout(timer.current);
	const start = (direction: 1 | -1) => {
		stepBy(direction);
		if (!latest.current.autorepeat) return;
		const repeat = (delay: number) => {
			timer.current = setTimeout(() => {
				stepBy(direction);
				repeat(80);
			}, delay);
		};
		repeat(400);
	};
	useEffect(() => stop, []);

	return (
		<PreviewFrame
			component="Stepper"
			defaults={{ step: 1, wraps: false, autorepeat: true, disabled: false, size: 'regular' }}
			fixed={[`min={${stepperRange.min}}`, `max={${stepperRange.max}}`]}
			handlers={{ onValueChange: 'setCopies' }}
			knobs={[
				{ prop: 'value', kind: 'number', min: stepperRange.min, max: stepperRange.max, step: 0.5 },
				{ prop: 'step', kind: 'number', min: 0.5, max: 5, step: 0.5 },
				{ prop: 'wraps', kind: 'boolean' },
				{ prop: 'autorepeat', kind: 'boolean' },
				{ prop: 'disabled', kind: 'boolean' },
				{ prop: 'size', kind: 'enum', options: controlSizes },
			]}
			state={state}
		>
			<div className="mac-row">
				<span className="mac-label">{`Copies: ${props.value}`}</span>
				<span className={cx('mac-stepper', `mac-${props.size}`)}>
					{([1, -1] as const).map((direction) => (
						<button
							aria-label={direction === 1 ? 'Increment' : 'Decrement'}
							disabled={props.disabled}
							key={direction}
							// A click without a pointer comes from the keyboard or assistive technology.
							onClick={(event) => {
								if (event.detail === 0) stepBy(direction);
							}}
							onPointerCancel={stop}
							onPointerDown={(event) => {
								event.currentTarget.setPointerCapture(event.pointerId);
								start(direction);
							}}
							onPointerUp={stop}
							type="button"
						>
							<svg aria-hidden viewBox="0 0 10 6">
								<path
									d={direction === 1 ? 'M2 5 5 2l3 3' : 'M2 1l3 3 3-3'}
									fill="none"
									stroke="currentColor"
									strokeLinecap="round"
									strokeLinejoin="round"
									strokeWidth="1.4"
								/>
							</svg>
						</button>
					))}
				</span>
			</div>
		</PreviewFrame>
	);
}

export function ProgressIndicatorPreview() {
	const state = usePreview<{ variant: 'bar' | 'spinner'; indeterminate: boolean; value: number; size: ControlSize }>({
		variant: 'bar',
		indeterminate: false,
		value: 45,
		size: 'regular',
	});
	const { props } = state;
	const fraction = Math.min(100, Math.max(0, props.value)) / 100;

	return (
		<PreviewFrame
			component="ProgressIndicator"
			defaults={{ variant: 'bar', indeterminate: false, value: 0, size: 'regular' }}
			knobs={[
				{ prop: 'variant', kind: 'enum', options: ['bar', 'spinner'] },
				{ prop: 'indeterminate', kind: 'boolean' },
				{ prop: 'value', kind: 'number', min: 0, max: 100, step: 1 },
				{ prop: 'size', kind: 'enum', options: controlSizes },
			]}
			omit={props.indeterminate ? ['value'] : []}
			state={state}
		>
			<div
				aria-valuemax={props.indeterminate ? undefined : 100}
				aria-valuemin={props.indeterminate ? undefined : 0}
				aria-valuenow={props.indeterminate ? undefined : props.value}
				className={cx(
					props.variant === 'bar' ? 'mac-progress' : 'mac-spinner',
					`mac-${props.size}`,
					props.indeterminate && 'is-indeterminate',
				)}
				role="progressbar"
				style={{ '--fraction': fraction }}
			>
				{props.variant === 'spinner' && props.indeterminate
					? Array.from({ length: 12 }, (_, index) => <i key={index} style={{ '--spoke': index }} />)
					: null}
				{props.variant === 'bar' ? <span /> : null}
			</div>
		</PreviewFrame>
	);
}
