import { X } from 'lucide-react';
import { useCallback, useRef, useState } from 'react';

import { controlSizes, PreviewFrame, usePreview } from './frame';
import { cx, MacMenu, MacPopover, SfSymbol } from './mac';

import type { ControlSize } from './frame';
import type { MenuEntry } from './mac';
import type { CSSProperties } from 'react';

function tint(color: string | undefined) {
	return color ? ({ '--tint': color } as CSSProperties) : undefined;
}

function Chevrons() {
	return (
		<svg aria-hidden className="mac-chevrons" viewBox="0 0 8 12">
			<path
				d="M1.5 4.5 4 2l2.5 2.5M1.5 7.5 4 10l2.5-2.5"
				fill="none"
				stroke="currentColor"
				strokeLinecap="round"
				strokeLinejoin="round"
				strokeWidth="1.3"
			/>
		</svg>
	);
}

function Disclosure() {
	return (
		<svg aria-hidden className="mac-chevrons" viewBox="0 0 8 12">
			<path
				d="M1.5 4.5 4 7l2.5-2.5"
				fill="none"
				stroke="currentColor"
				strokeLinecap="round"
				strokeLinejoin="round"
				strokeWidth="1.3"
			/>
		</svg>
	);
}

function useOpen() {
	const [open, setOpen] = useState(false);
	const close = useCallback(() => setOpen(false), []);
	return [open, setOpen, close] as const;
}

const sortOptions: MenuEntry[] = [
	{ id: 'modified', label: 'Date Modified' },
	{ id: 'created', label: 'Date Created' },
	{ id: 'title', label: 'Title' },
	{ id: 'separator', label: '', isSeparator: true },
	{ id: 'manual', label: 'Manual', symbolName: 'hand.draw' },
];

export function PopUpButtonPreview() {
	const state = usePreview<{
		selectedId: string | undefined;
		pullsDown: boolean;
		placeholder: string;
		disabled: boolean;
		size: ControlSize;
		tintColor: string | undefined;
	}>({
		selectedId: 'modified',
		pullsDown: false,
		placeholder: 'Actions',
		disabled: false,
		size: 'regular',
		tintColor: undefined,
	});
	const { props, set, emit } = state;
	const [open, setOpen, close] = useOpen();
	const selected = sortOptions.find((option) => option.id === props.selectedId && !option.isSeparator);

	return (
		<PreviewFrame
			component="PopUpButton"
			defaults={{ pullsDown: false, placeholder: 'Actions', disabled: false, size: 'regular' }}
			fixed={['options={options}']}
			handlers={{ onSelect: props.pullsDown ? 'runAction' : 'setSort' }}
			knobs={[
				{ prop: 'selectedId', kind: 'enum', options: ['modified', 'created', 'title', 'manual'], optional: true },
				{ prop: 'pullsDown', kind: 'boolean' },
				{ prop: 'placeholder', kind: 'text' },
				{ prop: 'disabled', kind: 'boolean' },
				{ prop: 'size', kind: 'enum', options: controlSizes },
				{ prop: 'tintColor', kind: 'color' },
			]}
			omit={props.pullsDown ? [] : ['placeholder']}
			preamble={`const options = [\n${sortOptions
				.map((option) =>
					option.isSeparator
						? `  { id: '${option.id}', label: '', isSeparator: true },`
						: `  { id: '${option.id}', label: '${option.label}'${option.symbolName ? `, symbolName: '${option.symbolName}'` : ''} },`,
				)
				.join('\n')}\n]`}
			stageStyle={{ minHeight: 240, alignItems: 'start' }}
			state={state}
		>
			<div className="mac-anchor">
				<button
					aria-expanded={open}
					aria-haspopup="menu"
					className={cx(
						'mac-button',
						'mac-button-push',
						'mac-popup',
						`mac-${props.size}`,
						props.tintColor && 'is-tinted',
					)}
					disabled={props.disabled}
					onClick={() => setOpen(!open)}
					style={tint(props.tintColor)}
					type="button"
				>
					<span>{props.pullsDown ? props.placeholder : (selected?.label ?? '')}</span>
					{props.pullsDown ? <Disclosure /> : <Chevrons />}
				</button>
				{open ? (
					<MacMenu
						checkedId={props.selectedId}
						items={sortOptions}
						onChoose={(id, index) => {
							emit('onSelect', id, index);
							if (!props.pullsDown) set({ selectedId: id });
						}}
						onClose={close}
					/>
				) : null}
			</div>
		</PreviewFrame>
	);
}

const tags = ['Design', 'Research', 'Personal', 'Errands', 'Reading'];

export function ComboBoxPreview() {
	const state = usePreview<{
		value: string;
		placeholder: string;
		completes: boolean;
		editable: boolean;
		disabled: boolean;
		size: ControlSize;
	}>({
		value: '',
		placeholder: 'Add a tag',
		completes: true,
		editable: true,
		disabled: false,
		size: 'regular',
	});
	const { props, set, emit } = state;
	const [open, setOpen, close] = useOpen();
	const input = useRef<HTMLInputElement>(null);

	const propose = (next: string) => {
		emit('onValueChange', next);
		set({ value: next });
	};

	return (
		<PreviewFrame
			component="ComboBox"
			defaults={{ completes: true, editable: true, disabled: false, size: 'regular' }}
			fixed={['items={tags}']}
			handlers={{ onValueChange: 'setTag', onSubmit: 'addTag' }}
			knobs={[
				{ prop: 'value', kind: 'text' },
				{ prop: 'placeholder', kind: 'text' },
				{ prop: 'completes', kind: 'boolean' },
				{ prop: 'editable', kind: 'boolean' },
				{ prop: 'disabled', kind: 'boolean' },
				{ prop: 'size', kind: 'enum', options: controlSizes },
			]}
			preamble={`const tags = [${tags.map((tag) => `'${tag}'`).join(', ')}]`}
			stageStyle={{ minHeight: 240, alignItems: 'start' }}
			state={state}
		>
			<div className={cx('mac-anchor', 'mac-combo', `mac-${props.size}`)}>
				<input
					aria-label="Tag"
					className="mac-field"
					disabled={props.disabled}
					onBlur={() => emit('onSubmit', props.value)}
					onChange={(event) => {
						const typed = event.target.value;
						const deleting = (event.nativeEvent as InputEvent).inputType.startsWith('delete');
						const match =
							props.completes && !deleting && typed !== ''
								? tags.find((tag) => tag.toLowerCase().startsWith(typed.toLowerCase()))
								: undefined;
						if (match && match.length > typed.length) {
							const completed = typed + match.slice(typed.length);
							propose(completed);
							requestAnimationFrame(() => input.current?.setSelectionRange(typed.length, completed.length));
						} else propose(typed);
					}}
					onKeyDown={(event) => {
						if (event.key === 'Enter') emit('onSubmit', props.value);
					}}
					placeholder={props.placeholder}
					readOnly={!props.editable}
					ref={input}
					value={props.value}
				/>
				<button
					aria-expanded={open}
					aria-haspopup="menu"
					aria-label="Show tags"
					className="mac-combo-button"
					disabled={props.disabled}
					onClick={() => setOpen(!open)}
					type="button"
				>
					<Disclosure />
				</button>
				{open ? (
					<MacMenu
						checkedId={tags.find((tag) => tag === props.value)}
						items={tags.map((tag) => ({ id: tag, label: tag }))}
						onChoose={(id) => propose(id)}
						onClose={close}
					/>
				) : null}
			</div>
		</PreviewFrame>
	);
}

export function SearchFieldPreview() {
	const state = usePreview<{
		value: string;
		placeholder: string;
		sendsWholeSearchString: boolean;
		disabled: boolean;
		size: ControlSize;
	}>({
		value: '',
		placeholder: 'Search notes',
		sendsWholeSearchString: false,
		disabled: false,
		size: 'regular',
	});
	const { props, set, emit } = state;
	// With `sendsWholeSearchString` the field holds the typed text until Return.
	const [typed, setTyped] = useState<string>();
	const text = props.sendsWholeSearchString ? (typed ?? props.value) : props.value;

	const propose = (next: string) => {
		if (next === props.value) return;
		emit('onValueChange', next);
		set({ value: next });
	};
	const cancel = () => {
		setTyped(undefined);
		propose('');
		emit('onCancel');
	};

	return (
		<PreviewFrame
			component="SearchField"
			defaults={{ sendsWholeSearchString: false, disabled: false, size: 'regular' }}
			handlers={{ onValueChange: 'setQuery', onSubmit: 'runSearch', onCancel: 'clearResults' }}
			knobs={[
				{ prop: 'value', kind: 'text' },
				{ prop: 'placeholder', kind: 'text' },
				{ prop: 'sendsWholeSearchString', kind: 'boolean' },
				{ prop: 'disabled', kind: 'boolean' },
				{ prop: 'size', kind: 'enum', options: controlSizes },
			]}
			state={state}
		>
			<div className={cx('mac-search', `mac-${props.size}`)}>
				<SfSymbol className="mac-search-glass" name="magnifyingglass" />
				<input
					aria-label="Search notes"
					disabled={props.disabled}
					onChange={(event) => {
						// With `sendsWholeSearchString`, text is reported on Return or by the clear button and Escape.
						if (props.sendsWholeSearchString) setTyped(event.target.value);
						else {
							setTyped(undefined);
							propose(event.target.value);
						}
					}}
					onKeyDown={(event) => {
						if (event.key === 'Enter') {
							if (props.sendsWholeSearchString) propose(text);
							setTyped(undefined);
							emit('onSubmit', text);
						} else if (event.key === 'Escape') cancel();
					}}
					placeholder={props.placeholder}
					type="text"
					value={text}
				/>
				{text === '' ? null : (
					<button
						aria-label="Clear"
						className="mac-search-clear"
						disabled={props.disabled}
						onClick={cancel}
						type="button"
					>
						<X strokeWidth={3} />
					</button>
				)}
			</div>
		</PreviewFrame>
	);
}

// A fixed moment, shown in UTC so the server-rendered page and the browser agree.
const startTimestamp = Date.parse('2026-12-08T09:30:00Z');
const dateFormat = new Intl.DateTimeFormat('en-US', {
	timeZone: 'UTC',
	month: 'numeric',
	day: 'numeric',
	year: 'numeric',
});
const timeFormat = new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', hour: 'numeric', minute: '2-digit' });
const monthFormat = new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', month: 'long', year: 'numeric' });
const readableFormat = new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', dateStyle: 'medium', timeStyle: 'short' });

/** A timestamp as a date, next to the milliseconds a call or the code shows. */
const readable = (timestamp: number) => `${readableFormat.format(timestamp)} UTC`;
const timestampNote = (_name: string, [timestamp]: unknown[]) =>
	typeof timestamp === 'number' ? readable(timestamp) : undefined;
const day = 86_400_000;

type DateUnit = 'month' | 'day' | 'year' | 'hour' | 'minute';

const monthLength = (date: Date) => new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)).getUTCDate();

function shift(timestamp: number, unit: DateUnit, by: number) {
	const date = new Date(timestamp);
	if (unit === 'month' || unit === 'year') {
		// From the 1st, so a day the new month doesn't have becomes its last day instead of running into the next month.
		const dayOfMonth = date.getUTCDate();
		date.setUTCDate(1);
		if (unit === 'month') date.setUTCMonth(date.getUTCMonth() + by);
		else date.setUTCFullYear(date.getUTCFullYear() + by);
		date.setUTCDate(Math.min(dayOfMonth, monthLength(date)));
	}
	if (unit === 'day') date.setUTCDate(date.getUTCDate() + by);
	if (unit === 'hour') date.setUTCHours(date.getUTCHours() + by);
	if (unit === 'minute') date.setUTCMinutes(date.getUTCMinutes() + by);
	return date.getTime();
}

export function DatePickerPreview() {
	const state = usePreview<{
		timestampMs: number;
		mode: 'date' | 'time' | 'dateAndTime';
		pickerStyle: 'field' | 'graphical';
		disabled: boolean;
		size: ControlSize;
		tintColor: string | undefined;
	}>(
		{
			timestampMs: startTimestamp,
			mode: 'date',
			pickerStyle: 'field',
			disabled: false,
			size: 'regular',
			tintColor: undefined,
		},
		timestampNote,
	);
	const { props, set, emit } = state;
	const [unit, setUnit] = useState<DateUnit>('day');
	const propose = (next: number) => {
		emit('onValueChange', next);
		set({ timestampMs: next });
	};
	const showsDate = props.mode !== 'time';
	const showsTime = props.mode !== 'date';
	const isTimeUnit = unit === 'hour' || unit === 'minute';
	// The stepper changes the chosen part, or the first part the mode shows.
	const activeUnit = isTimeUnit ? (showsTime ? unit : 'day') : showsDate ? unit : 'hour';
	const date = new Date(props.timestampMs);

	const segment = (name: DateUnit, text: string) => (
		<button
			aria-pressed={unit === name}
			className="mac-date-part"
			disabled={props.disabled}
			key={name}
			onClick={() => setUnit(name)}
			onKeyDown={(event) => {
				if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
					event.preventDefault();
					propose(shift(props.timestampMs, name, event.key === 'ArrowUp' ? 1 : -1));
				}
			}}
			type="button"
		>
			{text}
		</button>
	);

	const [month, dayOfMonth, year] = dateFormat.format(date).split('/');
	const [clock, meridiem] = timeFormat.format(date).split(' ');
	const [hour, minute] = clock.split(':');

	const monthStart = Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1);
	const firstWeekday = new Date(monthStart).getUTCDay();
	const timeOfDay = props.timestampMs - Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());

	return (
		<PreviewFrame
			component="DatePicker"
			defaults={{ mode: 'date', pickerStyle: 'field', disabled: false, size: 'regular' }}
			handlers={{ onValueChange: 'setRemindAt' }}
			knobs={[
				{ prop: 'mode', kind: 'enum', options: ['date', 'time', 'dateAndTime'] },
				{ prop: 'pickerStyle', kind: 'enum', options: ['field', 'graphical'] },
				{ prop: 'disabled', kind: 'boolean' },
				{ prop: 'size', kind: 'enum', options: controlSizes },
				{ prop: 'tintColor', kind: 'color' },
			]}
			state={state}
		>
			{props.pickerStyle === 'field' ? (
				<div
					className={cx('mac-date', `mac-${props.size}`)}
					style={props.tintColor ? { color: props.tintColor } : undefined}
				>
					<span className="mac-date-field">
						{showsDate ? (
							<>
								{segment('month', month)}/{segment('day', dayOfMonth)}/{segment('year', year)}
							</>
						) : null}
						{showsDate && showsTime ? <span className="mac-date-gap" /> : null}
						{showsTime ? (
							<>
								{segment('hour', hour)}:{segment('minute', minute)} {meridiem}
							</>
						) : null}
					</span>
					<span className="mac-stepper">
						{([1, -1] as const).map((direction) => (
							<button
								aria-label={direction === 1 ? 'Increment' : 'Decrement'}
								disabled={props.disabled}
								key={direction}
								onClick={() => propose(shift(props.timestampMs, activeUnit, direction))}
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
			) : (
				<div className={cx('mac-date-graphical', props.disabled && 'is-disabled')}>
					{showsDate ? (
						<div className="mac-calendar">
							<div className="mac-calendar-head">
								<button
									aria-label="Previous month"
									disabled={props.disabled}
									onClick={() => propose(shift(props.timestampMs, 'month', -1))}
									type="button"
								>
									<SfSymbol name="chevron.left" />
								</button>
								<span>{monthFormat.format(date)}</span>
								<button
									aria-label="Next month"
									disabled={props.disabled}
									onClick={() => propose(shift(props.timestampMs, 'month', 1))}
									type="button"
								>
									<SfSymbol name="chevron.right" />
								</button>
							</div>
							<div className="mac-calendar-grid">
								{['S', 'M', 'T', 'W', 'T', 'F', 'S'].map((weekday, index) => (
									<span className="mac-calendar-weekday" key={index}>
										{weekday}
									</span>
								))}
								{Array.from({ length: firstWeekday }, (_, index) => (
									<span key={`blank-${index}`} />
								))}
								{Array.from({ length: monthLength(date) }, (_, index) => (
									<button
										aria-pressed={index + 1 === date.getUTCDate()}
										disabled={props.disabled}
										key={index}
										onClick={() => propose(monthStart + index * day + timeOfDay)}
										type="button"
									>
										{index + 1}
									</button>
								))}
							</div>
						</div>
					) : null}
					{showsTime ? <Clock timestamp={props.timestampMs} /> : null}
				</div>
			)}
		</PreviewFrame>
	);
}

function Clock({ timestamp }: { readonly timestamp: number }) {
	const date = new Date(timestamp);
	const minutes = date.getUTCMinutes();
	const hours = (date.getUTCHours() % 12) + minutes / 60;
	return (
		<svg aria-label={timeFormat.format(date)} className="mac-clock" role="img" viewBox="0 0 100 100">
			<circle cx="50" cy="50" r="46" />
			{Array.from({ length: 12 }, (_, index) => (
				<line
					key={index}
					transform={`rotate(${index * 30} 50 50)`}
					x1="50"
					x2="50"
					y1="8"
					y2={index % 3 === 0 ? 16 : 12}
				/>
			))}
			<line className="mac-clock-hour" transform={`rotate(${hours * 30} 50 50)`} x1="50" x2="50" y1="50" y2="27" />
			<line className="mac-clock-minute" transform={`rotate(${minutes * 6} 50 50)`} x1="50" x2="50" y1="50" y2="15" />
			<circle className="mac-clock-pin" cx="50" cy="50" r="2.5" />
		</svg>
	);
}

const wellColors = [
	'#ff453a',
	'#ff9f0a',
	'#ffd60a',
	'#30d158',
	'#64d2ff',
	'#0a84ff',
	'#5e5ce6',
	'#bf5af2',
	'#ff375f',
	'#ffffff',
	'#8e8e93',
	'#1c1c1e',
];

function hex8(color: string, alpha: number) {
	const rgb = color.replace('#', '').slice(0, 6).toLowerCase();
	return `#${rgb}${Math.round(alpha * 255)
		.toString(16)
		.padStart(2, '0')}`;
}

export function ColorWellPreview() {
	const state = usePreview<{
		color: string;
		supportsAlpha: boolean;
		wellStyle: 'default' | 'minimal' | 'expanded';
		disabled: boolean;
		size: ControlSize;
	}>({
		color: '#ffd60aff',
		supportsAlpha: true,
		wellStyle: 'minimal',
		disabled: false,
		size: 'regular',
	});
	const { props, set, emit } = state;
	const [open, setOpen, close] = useOpen();
	const panel = useRef<HTMLInputElement>(null);
	const alpha = Number.parseInt(props.color.slice(7, 9) || 'ff', 16) / 255;

	const propose = (hex: string) => {
		emit('onColorChange', Number.parseInt(hex.slice(1), 16) >>> 0, hex);
		set({ color: hex });
	};

	return (
		<PreviewFrame
			component="ColorWell"
			defaults={{ supportsAlpha: true, wellStyle: 'minimal', disabled: false, size: 'regular' }}
			handlers={{ onColorChange: '(_rgba, hex) => setColor(hex)' }}
			knobs={[
				{ prop: 'wellStyle', kind: 'enum', options: ['minimal', 'default', 'expanded'] },
				{ prop: 'supportsAlpha', kind: 'boolean' },
				{ prop: 'disabled', kind: 'boolean' },
				{ prop: 'size', kind: 'enum', options: controlSizes },
			]}
			stageStyle={{ minHeight: 300, alignItems: 'start' }}
			state={state}
		>
			<div className={cx('mac-anchor', 'mac-well', `mac-well-${props.wellStyle}`, `mac-${props.size}`)}>
				<button
					aria-expanded={props.wellStyle === 'default' ? undefined : open}
					aria-label="Highlight color"
					className="mac-well-swatch"
					disabled={props.disabled}
					onClick={() => (props.wellStyle === 'default' ? panel.current?.click() : setOpen(!open))}
					style={{ '--swatch': props.color }}
					type="button"
				>
					<span />
					{props.wellStyle === 'minimal' ? <Disclosure /> : null}
				</button>
				{props.wellStyle === 'expanded' ? (
					<button
						aria-label="Show Colors"
						className="mac-well-panel"
						disabled={props.disabled}
						onClick={() => panel.current?.click()}
						type="button"
					>
						<span />
					</button>
				) : null}
				<input
					aria-hidden
					className="mac-well-input"
					onChange={(event) => propose(hex8(event.target.value, alpha))}
					ref={panel}
					tabIndex={-1}
					type="color"
					value={props.color.slice(0, 7)}
				/>
				{open ? (
					<MacPopover onClose={close}>
						<div className="mac-well-grid">
							{wellColors.map((color) => (
								<button
									aria-label={color}
									aria-pressed={props.color.slice(0, 7) === color}
									key={color}
									onClick={() => propose(hex8(color, alpha))}
									style={{ background: color }}
									type="button"
								/>
							))}
						</div>
						{props.supportsAlpha ? (
							<label className="mac-well-alpha">
								Opacity
								<input
									max={1}
									min={0}
									onChange={(event) => propose(hex8(props.color, Number(event.target.value)))}
									step={0.05}
									type="range"
									value={alpha}
								/>
							</label>
						) : null}
						<button
							className="mac-well-more"
							onClick={() => {
								close();
								panel.current?.click();
							}}
							type="button"
						>
							Show Colors…
						</button>
					</MacPopover>
				) : null}
			</div>
		</PreviewFrame>
	);
}
