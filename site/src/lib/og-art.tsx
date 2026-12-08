/**
 * The right-hand art of the social images: the home page's Mac and iPhone, a drawn AppKit control for each control
 * guide, and the layer stack for every other page. Plain boxes, so Takumi lays them out like the page.
 */
import type { ParityStatus } from './parity';
import type { CSSProperties, ReactNode } from 'react';

export const colors = {
	background: '#1d2027',
	raised: '#262a33',
	line: '#343a46',
	ink: '#eceae4',
	muted: '#a0a6b1',
	faint: '#737a87',
	accent: '#a3bcff',
	layers: ['#a3bcff', '#c7b6ff', '#f2a7cb', '#f3c27c', '#8fd8c4'],
};

/** The drawn app's dark appearance, as on the landing page. */
const mac = {
	window: '#1e1f24',
	bar: '#27282e',
	sidebar: '#2b2c32',
	text: '#e7e7ea',
	dim: '#9a9ba3',
	sep: 'rgba(255, 255, 255, 0.09)',
	control: '#3a3b42',
	blue: '#2f7cf6',
	row: 'rgba(255, 255, 255, 0.05)',
};

function svg(body: string, viewBox: string) {
	return `data:image/svg+xml;utf8,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="${viewBox}">${body}</svg>`)}`;
}

/** Modifier-key glyphs, drawn because the image fonts don't include them. */
function glyph(name: 'cmd' | 'opt' | 'ctrl' | 'shift', color: string) {
	const stroke = `fill="none" stroke="${color}" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"`;
	const paths = {
		cmd: `<path d="M6 6h4v4H6zM6 6V4.5A1.5 1.5 0 1 0 4.5 6H6zM10 6V4.5A1.5 1.5 0 1 1 11.5 6H10zM6 10v1.5A1.5 1.5 0 1 1 4.5 10H6zM10 10v1.5a1.5 1.5 0 1 0 1.5-1.5H10z" ${stroke}/>`,
		opt: `<path d="M2 4.5h3.5l5 7H14M9.5 4.5H14" ${stroke}/>`,
		ctrl: `<path d="M4 9.5 8 5.5l4 4" ${stroke}/>`,
		shift: `<path d="M8 2.5 13.5 8H10.5v5h-5V8H2.5z" ${stroke}/>`,
	};
	return svg(paths[name], '0 0 16 16');
}

type Modifier = 'cmd' | 'opt' | 'ctrl' | 'shift';

/** A shortcut as macOS writes it in menus: modifier glyphs, then the key. */
function Shortcut({
	mods,
	letter,
	color,
}: {
	readonly mods: Modifier[];
	readonly letter: string;
	readonly color: string;
}) {
	return (
		<span style={{ display: 'flex', alignItems: 'center', gap: 1, color }}>
			{mods.map((mod) => (
				<img alt="" height={18} key={mod} src={glyph(mod, color)} width={18} />
			))}
			{letter}
		</span>
	);
}

const icons = {
	updown: svg(
		'<path d="M4 6.5 8 2.5l4 4M4 9.5l4 4 4-4" fill="none" stroke="#e7e7ea" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>',
		'0 0 16 16',
	),
	down: svg(
		'<path d="M4 6l4 4 4-4" fill="none" stroke="#e7e7ea" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>',
		'0 0 16 16',
	),
	check: svg(
		'<path d="M3.5 8.5l3 3 6-7" fill="none" stroke="#fff" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>',
		'0 0 16 16',
	),
	minus: svg('<path d="M4 8h8" stroke="#fff" stroke-width="2.2" stroke-linecap="round"/>', '0 0 16 16'),
	search: svg(
		'<circle cx="7" cy="7" r="4.6" fill="none" stroke="#9a9ba3" stroke-width="1.8"/><path d="M10.5 10.5 14 14" stroke="#9a9ba3" stroke-width="1.8" stroke-linecap="round"/>',
		'0 0 16 16',
	),
	clear: svg(
		'<circle cx="8" cy="8" r="7" fill="#7b7c85"/><path d="M5.5 5.5l5 5m0-5-5 5" stroke="#1e1f24" stroke-width="1.6" stroke-linecap="round"/>',
		'0 0 16 16',
	),
	star: svg(
		'<path d="M8 1.5l1.9 4.2 4.6.5-3.4 3.1 1 4.5L8 11.5 3.9 13.8l1-4.5L1.5 6.2l4.6-.5z" fill="#9a9ba3"/>',
		'0 0 16 16',
	),
	moon: svg('<path d="M10.5 2.5a6 6 0 1 0 3 8.6A5 5 0 0 1 10.5 2.5z" fill="#2f7cf6"/>', '0 0 16 16'),
	planet: svg(
		'<circle cx="8" cy="8" r="4" fill="none" stroke="#e7e7ea" stroke-width="1.6"/><ellipse cx="8" cy="8" rx="7.2" ry="2.4" fill="none" stroke="#e7e7ea" stroke-width="1.3" transform="rotate(-20 8 8)"/>',
		'0 0 16 16',
	),
	sidebar: svg(
		'<rect x="1.5" y="3" width="13" height="10" rx="2" fill="none" stroke="#9a9ba3" stroke-width="1.4"/><path d="M6 3v10" stroke="#9a9ba3" stroke-width="1.4"/>',
		'0 0 16 16',
	),
	spinner: svg(
		Array.from({ length: 12 }, (_, index) => {
			const opacity = (0.15 + (index / 12) * 0.85).toFixed(2);
			return `<rect x="15" y="2" width="2.6" height="8" rx="1.3" fill="#e7e7ea" fill-opacity="${opacity}" transform="rotate(${index * 30} 16.3 16)"/>`;
		}).join(''),
		'0 0 32 32',
	),
	sky: svg(
		`<defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#0b1230"/><stop offset="1" stop-color="#1d2a4c"/></linearGradient></defs><rect width="200" height="100" fill="url(#g)"/>${[
			[22, 18],
			[48, 62],
			[80, 30],
			[110, 74],
			[134, 20],
			[160, 52],
			[184, 34],
			[64, 84],
			[96, 12],
			[150, 86],
		]
			.map(
				([x, y], index) =>
					`<circle cx="${x}" cy="${y}" r="${index % 3 === 0 ? 1.6 : 1}" fill="#fff" fill-opacity="${index % 2 ? 0.6 : 0.9}"/>`,
			)
			.join(
				'',
			)}<path d="M80 30 L110 44 L134 20 M110 44 L118 66" fill="none" stroke="#a3bcff" stroke-opacity="0.55" stroke-width="1"/><circle cx="110" cy="44" r="10" fill="#c7b6ff" fill-opacity="0.18"/>`,
		'0 0 200 100',
	),
};

function Img({ src, size, style }: { readonly src: string; readonly size: number; readonly style?: CSSProperties }) {
	return <img alt="" height={size} src={src} style={style} width={size} />;
}

const font = { fontFamily: 'Funnel Sans', color: mac.text };

function Button({
	title,
	primary,
	width,
}: {
	readonly title: string;
	readonly primary?: boolean;
	readonly width?: number;
}) {
	return (
		<div
			style={{
				display: 'flex',
				alignItems: 'center',
				justifyContent: 'center',
				height: 44,
				width,
				padding: '0 26px',
				borderRadius: 10,
				fontSize: 22,
				fontWeight: 500,
				...font,
				color: '#fff',
				backgroundColor: primary ? mac.blue : mac.control,
				boxShadow: '0 1px 0 rgba(255,255,255,0.08) inset, 0 2px 6px rgba(0,0,0,0.35)',
			}}
		>
			{title}
		</div>
	);
}

function Field({
	children,
	width,
	round,
}: {
	readonly children: ReactNode;
	readonly width: number;
	readonly round?: boolean;
}) {
	return (
		<div
			style={{
				display: 'flex',
				alignItems: 'center',
				gap: 10,
				width,
				height: 46,
				padding: '0 14px',
				borderRadius: round ? 23 : 9,
				backgroundColor: '#2a2b31',
				border: `1.5px solid ${mac.sep}`,
				fontSize: 22,
				...font,
			}}
		>
			{children}
		</div>
	);
}

function Box({ checked, mixed }: { readonly checked?: boolean; readonly mixed?: boolean }) {
	const on = checked || mixed;
	return (
		<div
			style={{
				display: 'flex',
				alignItems: 'center',
				justifyContent: 'center',
				width: 28,
				height: 28,
				borderRadius: 7,
				backgroundColor: on ? mac.blue : mac.control,
				border: on ? 'none' : `1.5px solid rgba(255,255,255,0.16)`,
			}}
		>
			{on ? <Img size={20} src={mixed ? icons.minus : icons.check} /> : null}
		</div>
	);
}

function Radio({ on }: { readonly on?: boolean }) {
	return (
		<div
			style={{
				display: 'flex',
				alignItems: 'center',
				justifyContent: 'center',
				width: 28,
				height: 28,
				borderRadius: 14,
				backgroundColor: on ? mac.blue : mac.control,
				border: on ? 'none' : `1.5px solid rgba(255,255,255,0.16)`,
			}}
		>
			{on ? <div style={{ width: 11, height: 11, borderRadius: 6, backgroundColor: '#fff' }} /> : null}
		</div>
	);
}

function Row({ children, gap = 14 }: { readonly children: ReactNode; readonly gap?: number }) {
	return <div style={{ display: 'flex', alignItems: 'center', gap, fontSize: 23, ...font }}>{children}</div>;
}

function Column({ children, gap = 20 }: { readonly children: ReactNode; readonly gap?: number }) {
	return <div style={{ display: 'flex', flexDirection: 'column', gap }}>{children}</div>;
}

function Popup({ title, width = 230 }: { readonly title: string; readonly width?: number }) {
	return (
		<div
			style={{
				display: 'flex',
				alignItems: 'center',
				justifyContent: 'space-between',
				width,
				height: 44,
				padding: '0 8px 0 18px',
				borderRadius: 10,
				backgroundColor: mac.control,
				boxShadow: '0 1px 0 rgba(255,255,255,0.08) inset, 0 2px 6px rgba(0,0,0,0.35)',
				fontSize: 22,
				...font,
			}}
		>
			{title}
			<div
				style={{
					display: 'flex',
					alignItems: 'center',
					justifyContent: 'center',
					width: 30,
					height: 30,
					borderRadius: 7,
					backgroundColor: mac.blue,
				}}
			>
				<Img size={18} src={icons.updown} />
			</div>
		</div>
	);
}

function Menu({
	items,
	selected,
	width,
}: {
	readonly items: string[];
	readonly selected: number;
	readonly width: number;
}) {
	return (
		<div
			style={{
				display: 'flex',
				flexDirection: 'column',
				width,
				padding: 7,
				borderRadius: 12,
				backgroundColor: '#2c2d33',
				border: `1px solid ${mac.sep}`,
				boxShadow: '0 12px 30px rgba(0,0,0,0.45)',
				fontSize: 21,
				...font,
			}}
		>
			{items.map((item, index) => (
				<div
					key={item}
					style={{
						display: 'flex',
						padding: '7px 12px',
						borderRadius: 7,
						backgroundColor: index === selected ? mac.blue : 'transparent',
					}}
				>
					{item}
				</div>
			))}
		</div>
	);
}

const controls = {
	button: () => (
		<Row gap={16}>
			<Button title="Cancel" />
			<Button primary title="Plan session" />
		</Row>
	),
	'segmented-control': () => (
		<div
			style={{
				display: 'flex',
				padding: 3,
				borderRadius: 11,
				backgroundColor: '#2a2b31',
				border: `1.5px solid ${mac.sep}`,
				fontSize: 22,
				...font,
			}}
		>
			{['Chart', 'Photos', 'Notes'].map((item) => (
				<div
					key={item}
					style={{
						display: 'flex',
						padding: '9px 24px',
						borderRadius: 8,
						backgroundColor: item === 'Photos' ? '#55565f' : 'transparent',
						boxShadow: item === 'Photos' ? '0 2px 6px rgba(0,0,0,0.35)' : 'none',
					}}
				>
					{item}
				</div>
			))}
		</div>
	),
	switch: () => (
		<Column gap={22}>
			{[
				['Track the target', true],
				['Dim the screen', false],
			].map(([label, on]) => (
				<Row gap={18} key={String(label)}>
					<div
						style={{
							display: 'flex',
							alignItems: 'center',
							justifyContent: on ? 'flex-end' : 'flex-start',
							width: 58,
							height: 34,
							padding: 3,
							borderRadius: 17,
							backgroundColor: on ? mac.blue : mac.control,
						}}
					>
						<div style={{ width: 28, height: 28, borderRadius: 14, backgroundColor: '#fff' }} />
					</div>
					{label}
				</Row>
			))}
		</Column>
	),
	checkbox: () => (
		<Column>
			<Row>
				<Box mixed />
				All layers
			</Row>
			<Row>
				<Box checked />
				Constellation lines
			</Row>
			<Row>
				<Box />
				Planet orbits
			</Row>
		</Column>
	),
	'radio-group': () => (
		<Column>
			{['Naked eye', 'Binoculars', 'Telescope'].map((label, index) => (
				<Row key={label}>
					<Radio on={index === 2} />
					{label}
				</Row>
			))}
		</Column>
	),
	slider: () => (
		<Column gap={14}>
			<div style={{ display: 'flex', alignItems: 'center', width: 330, height: 34 }}>
				<div style={{ display: 'flex', width: 140, height: 6, borderRadius: 3, backgroundColor: mac.blue }} />
				<div
					style={{
						width: 30,
						height: 30,
						marginLeft: -6,
						borderRadius: 15,
						backgroundColor: '#fff',
						boxShadow: '0 2px 6px rgba(0,0,0,0.45)',
					}}
				/>
				<div
					style={{ display: 'flex', flex: 1, height: 6, marginLeft: -6, borderRadius: 3, backgroundColor: mac.control }}
				/>
			</div>
			<div style={{ display: 'flex', justifyContent: 'space-between', width: 330, padding: '0 14px' }}>
				{Array.from({ length: 7 }, (_, index) => (
					<div key={index} style={{ width: 2, height: 10, backgroundColor: mac.dim }} />
				))}
			</div>
		</Column>
	),
	stepper: () => (
		<Row gap={12}>
			<Field width={110}>
				<span style={{ marginLeft: 'auto' }}>12</span>
			</Field>
			<div
				style={{
					display: 'flex',
					flexDirection: 'column',
					width: 30,
					height: 50,
					borderRadius: 8,
					backgroundColor: mac.control,
					boxShadow: '0 2px 6px rgba(0,0,0,0.35)',
				}}
			>
				<Img
					size={25}
					src={svg(
						'<path d="M4 10l4-4 4 4" fill="none" stroke="#e7e7ea" stroke-width="1.8" stroke-linecap="round"/>',
						'0 0 16 16',
					)}
					style={{ margin: '0 auto' }}
				/>
				<div style={{ height: 1, backgroundColor: mac.sep }} />
				<Img size={24} src={icons.down} style={{ margin: '0 auto' }} />
			</div>
			<span style={{ color: mac.dim }}>frames per capture</span>
		</Row>
	),
	'progress-indicator': () => (
		<Column gap={30}>
			<div style={{ display: 'flex', width: 340, height: 10, borderRadius: 5, backgroundColor: mac.control }}>
				<div style={{ width: 220, height: 10, borderRadius: 5, backgroundColor: mac.blue }} />
			</div>
			<Row gap={16}>
				<Img size={40} src={icons.spinner} />
				<span style={{ color: mac.dim }}>Stacking 24 frames</span>
			</Row>
		</Column>
	),
	'pop-up-button': () => (
		<Column gap={10}>
			<Popup title="Binoculars" />
			<Menu items={['Naked eye', 'Binoculars', 'Telescope']} selected={1} width={230} />
		</Column>
	),
	'combo-box': () => (
		<Column gap={10}>
			<div style={{ display: 'flex' }}>
				<Field width={250}>Orion</Field>
				<div
					style={{
						display: 'flex',
						alignItems: 'center',
						justifyContent: 'center',
						width: 40,
						height: 46,
						marginLeft: -8,
						borderRadius: 9,
						backgroundColor: mac.blue,
					}}
				>
					<Img size={20} src={icons.down} />
				</div>
			</div>
			<Menu items={['Orion Nebula', 'Orion Belt', "Orion's Sword"]} selected={0} width={282} />
		</Column>
	),
	'search-field': () => (
		<Field round width={330}>
			<Img size={22} src={icons.search} />
			<span>Pleia</span>
			<Img size={22} src={icons.clear} style={{ marginLeft: 'auto' }} />
		</Field>
	),
	'date-picker': () => {
		const days = Array.from({ length: 35 }, (_, index) => index - 1);
		return (
			<Column gap={12}>
				<Field width={300}>
					<span>Tue, December 8</span>
					<span style={{ color: mac.dim, marginLeft: 'auto' }}>21:30</span>
				</Field>
				<div
					style={{
						display: 'flex',
						flexWrap: 'wrap',
						width: 300,
						padding: 10,
						borderRadius: 12,
						backgroundColor: '#2a2b31',
						border: `1.5px solid ${mac.sep}`,
					}}
				>
					{days.map((day) => (
						<div
							key={day}
							style={{
								display: 'flex',
								alignItems: 'center',
								justifyContent: 'center',
								width: 40,
								height: 30,
								borderRadius: 15,
								fontSize: 16,
								...font,
								color: day < 1 || day > 31 ? 'transparent' : mac.text,
								backgroundColor: day === 8 ? mac.blue : 'transparent',
							}}
						>
							{day < 1 || day > 31 ? '' : String(day)}
						</div>
					))}
				</div>
			</Column>
		);
	},
	'color-well': () => (
		<Row gap={18}>
			<div
				style={{
					display: 'flex',
					width: 96,
					height: 48,
					padding: 6,
					borderRadius: 10,
					backgroundColor: mac.control,
					boxShadow: '0 2px 6px rgba(0,0,0,0.35)',
				}}
			>
				<div style={{ flex: 1, borderRadius: 5, backgroundColor: '#c7b6ff' }} />
			</div>
			Line color
		</Row>
	),
	'source-list': () => (
		<div
			style={{
				display: 'flex',
				flexDirection: 'column',
				width: 300,
				padding: 12,
				borderRadius: 14,
				backgroundColor: mac.sidebar,
				fontSize: 21,
				...font,
			}}
		>
			<span style={{ fontSize: 16, color: mac.dim, padding: '4px 10px 8px' }}>Tonight</span>
			{[
				['Moon', icons.moon, ''],
				['Jupiter', icons.planet, ''],
				['Orion Nebula', icons.star, 'M42'],
				['Pleiades', icons.star, 'M45'],
			].map(([name, icon, badge]) => (
				<div
					key={name}
					style={{
						display: 'flex',
						alignItems: 'center',
						gap: 12,
						padding: '8px 10px',
						borderRadius: 8,
						backgroundColor: name === 'Orion Nebula' ? mac.blue : 'transparent',
					}}
				>
					<Img size={20} src={icon} />
					{name}
					{badge ? (
						<span style={{ marginLeft: 'auto', fontSize: 16, color: name === 'Orion Nebula' ? '#fff' : mac.dim }}>
							{badge}
						</span>
					) : null}
				</div>
			))}
		</div>
	),
	'window-toolbar': () => (
		<div style={{ display: 'flex', width: 410 }}>
			<Window>
				<div
					style={{
						display: 'flex',
						alignItems: 'center',
						gap: 14,
						padding: '14px 16px',
						backgroundColor: mac.bar,
						borderBottom: `1px solid ${mac.sep}`,
					}}
				>
					<Lights />
					<Img size={22} src={icons.sidebar} />
					<div style={{ display: 'flex', flexDirection: 'column', ...font }}>
						<span style={{ fontSize: 18, fontWeight: 600 }}>Orion Nebula</span>
						<span style={{ fontSize: 13, color: mac.dim }}>Skylog</span>
					</div>
					<div
						style={{
							display: 'flex',
							alignItems: 'center',
							gap: 8,
							marginLeft: 'auto',
							width: 130,
							height: 30,
							padding: '0 10px',
							borderRadius: 8,
							backgroundColor: '#33343a',
							fontSize: 14,
							...font,
							color: mac.dim,
						}}
					>
						<Img size={14} src={icons.search} />
						Search
					</div>
				</div>
				<div style={{ display: 'flex', height: 120 }}>
					<img alt="" height={120} src={icons.sky} style={{ objectFit: 'cover' }} width={410} />
				</div>
			</Window>
		</div>
	),
} satisfies Record<string, () => ReactNode>;

function Lights() {
	return (
		<div style={{ display: 'flex', gap: 8 }}>
			{['#ff5f57', '#febc2e', '#28c840'].map((color) => (
				<div key={color} style={{ width: 13, height: 13, borderRadius: 7, backgroundColor: color }} />
			))}
		</div>
	);
}

function Window({ children, style }: { readonly children: ReactNode; readonly style?: CSSProperties }) {
	return (
		<div
			style={{
				display: 'flex',
				flexDirection: 'column',
				width: '100%',
				overflow: 'hidden',
				borderRadius: 16,
				backgroundColor: mac.window,
				border: `1px solid rgba(255,255,255,0.12)`,
				boxShadow: '0 24px 60px rgba(0,0,0,0.5)',
				...style,
			}}
		>
			{children}
		</div>
	);
}

/** A drawn control on a window, for a control guide. `undefined` when the page isn't one. */
export function controlArt(slug: string) {
	if (!(slug in controls)) return;
	const draw = controls[slug as keyof typeof controls];
	if (slug === 'window-toolbar') return draw();
	return (
		<div style={{ display: 'flex', width: 430, height: 340 }}>
			<Window>
				<div
					style={{
						display: 'flex',
						alignItems: 'center',
						padding: '14px 16px',
						backgroundColor: mac.bar,
						borderBottom: `1px solid ${mac.sep}`,
					}}
				>
					<Lights />
				</div>
				<div style={{ display: 'flex', flex: 1, alignItems: 'center', justifyContent: 'center' }}>{draw()}</div>
			</Window>
		</div>
	);
}

/** The home page's idea: one Skylog screen as a Mac window and on an iPhone. */
export function homeArt() {
	const rows = ['Moon', 'Jupiter', 'Orion Nebula', 'Pleiades'];
	return (
		<div style={{ display: 'flex', position: 'relative', width: 470, height: 360 }}>
			<div style={{ display: 'flex', position: 'absolute', left: 0, top: 10, width: 400, height: 280 }}>
				<Window>
					<div style={{ display: 'flex', flex: 1 }}>
						<div
							style={{
								display: 'flex',
								flexDirection: 'column',
								gap: 4,
								width: 128,
								padding: '14px 8px',
								backgroundColor: mac.sidebar,
								fontSize: 13,
								...font,
							}}
						>
							<Lights />
							<span style={{ marginTop: 14, padding: '0 6px', fontSize: 11, color: mac.dim }}>Tonight</span>
							{rows.map((row) => (
								<div
									key={row}
									style={{
										display: 'flex',
										padding: '5px 6px',
										borderRadius: 5,
										backgroundColor: row === 'Orion Nebula' ? mac.blue : 'transparent',
									}}
								>
									{row}
								</div>
							))}
						</div>
						<div style={{ display: 'flex', flexDirection: 'column', flex: 1, padding: 14, gap: 10, ...font }}>
							<span style={{ fontSize: 17, fontWeight: 600 }}>Orion Nebula</span>
							<img alt="" height={120} src={icons.sky} style={{ borderRadius: 8, objectFit: 'cover' }} width={242} />
							<div style={{ display: 'flex', gap: 6, fontSize: 12 }}>
								{['Chart', 'Photos', 'Notes'].map((item) => (
									<div
										key={item}
										style={{
											display: 'flex',
											padding: '4px 10px',
											borderRadius: 6,
											backgroundColor: item === 'Chart' ? '#55565f' : mac.control,
										}}
									>
										{item}
									</div>
								))}
								<div
									style={{
										display: 'flex',
										marginLeft: 'auto',
										padding: '4px 10px',
										borderRadius: 6,
										backgroundColor: mac.blue,
									}}
								>
									Start capture
								</div>
							</div>
						</div>
					</div>
				</Window>
			</div>
			<div
				style={{
					display: 'flex',
					flexDirection: 'column',
					position: 'absolute',
					right: 0,
					top: 70,
					width: 150,
					height: 290,
					padding: '30px 10px 12px',
					gap: 8,
					borderRadius: 30,
					backgroundColor: mac.window,
					border: '5px solid #0d0e11',
					boxShadow: '0 24px 60px rgba(0,0,0,0.55)',
					fontSize: 11,
					...font,
				}}
			>
				<span style={{ fontSize: 15, fontWeight: 600 }}>Orion Nebula</span>
				<img alt="" height={64} src={icons.sky} style={{ borderRadius: 8, objectFit: 'cover' }} width={120} />
				{rows.slice(0, 3).map((row) => (
					<div
						key={row}
						style={{
							display: 'flex',
							padding: '5px 6px',
							borderRadius: 6,
							backgroundColor: row === 'Orion Nebula' ? 'rgba(47,124,246,0.35)' : mac.row,
						}}
					>
						{row}
					</div>
				))}
				<div
					style={{
						display: 'flex',
						justifyContent: 'center',
						marginTop: 'auto',
						padding: 6,
						borderRadius: 14,
						backgroundColor: mac.blue,
					}}
				>
					Start capture
				</div>
			</div>
		</div>
	);
}

/** The layer stack from the landing page, for pages without their own art. */
export function layersArt() {
	return (
		<img
			alt=""
			height={300}
			src={svg(
				colors.layers
					.map(
						(hue, index) =>
							`<path d="M40 ${230 - index * 44} L200 ${180 - index * 44} L320 ${230 - index * 44} L160 ${280 - index * 44} Z" fill="${hue}" fill-opacity="${index === 4 ? 0.9 : 0.14}" stroke="${hue}" stroke-width="2" stroke-linejoin="round"/>`,
					)
					.join(''),
				'0 0 360 300',
			)}
			width={360}
		/>
	);
}

/** The platforms, as on the landing page's legend. */
export function platformChips() {
	return (
		<div style={{ display: 'flex', gap: 10 }}>
			{[
				['macOS', 'AppKit'],
				['iOS', 'UIKit'],
				['Windows', 'Planned'],
			].map(([name, detail]) => (
				<div
					key={name}
					style={{
						display: 'flex',
						alignItems: 'baseline',
						gap: 8,
						padding: '7px 14px',
						borderRadius: 10,
						border: `1.5px ${detail === 'Planned' ? 'dashed' : 'solid'} ${colors.line}`,
						fontSize: 21,
						color: colors.ink,
					}}
				>
					{name}
					<span style={{ fontSize: 18, color: colors.faint }}>{detail}</span>
				</div>
			))}
		</div>
	);
}

function MenuBar({ children }: { readonly children: ReactNode }) {
	return (
		<div
			style={{
				display: 'flex',
				alignItems: 'center',
				gap: 22,
				height: 40,
				padding: '0 18px',
				backgroundColor: 'rgba(40, 41, 48, 0.92)',
				borderBottom: `1px solid ${mac.sep}`,
				fontSize: 19,
				...font,
			}}
		>
			{children}
		</div>
	);
}

function Desktop({ children }: { readonly children: ReactNode }) {
	return (
		<div
			style={{
				display: 'flex',
				flexDirection: 'column',
				width: 440,
				height: 330,
				overflow: 'hidden',
				borderRadius: 16,
				backgroundImage: 'linear-gradient(160deg, #2a3350, #1b2033 60%, #241d33)',
				border: '1px solid rgba(255,255,255,0.12)',
				boxShadow: '0 24px 60px rgba(0,0,0,0.5)',
			}}
		>
			{children}
		</div>
	);
}

function Key({ label, mod }: { readonly label?: string; readonly mod?: Modifier }) {
	return (
		<div
			style={{
				display: 'flex',
				alignItems: 'center',
				justifyContent: 'center',
				width: 96,
				height: 96,
				borderRadius: 14,
				backgroundColor: '#2e2f36',
				border: '1.5px solid rgba(255,255,255,0.1)',
				boxShadow: '0 5px 0 #15161a, 0 10px 24px rgba(0,0,0,0.4)',
				fontSize: 40,
				...font,
			}}
		>
			{mod ? <img alt="" height={44} src={glyph(mod, mac.text)} width={44} /> : label}
		</div>
	);
}

function Terminal({ lines }: { readonly lines: [string, string][] }) {
	return (
		<div style={{ display: 'flex', width: 440 }}>
			<Window>
				<div
					style={{
						display: 'flex',
						alignItems: 'center',
						padding: '14px 16px',
						backgroundColor: mac.bar,
						borderBottom: `1px solid ${mac.sep}`,
					}}
				>
					<Lights />
				</div>
				<div
					style={{
						display: 'flex',
						flexDirection: 'column',
						gap: 10,
						padding: '18px 20px 26px',
						fontFamily: 'Geist Mono',
						fontSize: 18,
						color: mac.text,
					}}
				>
					{lines.map(([prompt, text]) => (
						<div key={text} style={{ display: 'flex', gap: 10 }}>
							<span style={{ color: prompt === '$' ? colors.accent : mac.dim }}>{prompt}</span>
							<span style={{ color: prompt === '$' ? mac.text : mac.dim }}>{text}</span>
						</div>
					))}
				</div>
			</Window>
		</div>
	);
}

const logoTile = svg(
	'<rect width="32" height="32" rx="8" fill="#2b303b"/><rect x="7.5" y="8" width="4.6" height="16" rx="1.4" fill="#eceae4"/><rect x="19.9" y="8" width="4.6" height="16" rx="1.4" fill="#eceae4"/><path d="M7.5 8 L12.1 8 L24.5 24 L19.9 24 Z" fill="#a3bcff" stroke="#2b303b" stroke-width="1.5" stroke-linejoin="round" paint-order="stroke" transform="translate(-0.7 -1)"/>',
	'0 0 32 32',
);

const code = { key: '#c7b6ff', string: '#8fd8c4', number: '#f3c27c', comment: '#737a87', name: '#a3bcff' };

const pages: Partial<Record<string, () => ReactNode>> = {
	'desktop-apis/windows': () => (
		<div style={{ display: 'flex', position: 'relative', width: 440, height: 330 }}>
			{[0, 1].map((index) => (
				<div
					key={index}
					style={{ display: 'flex', position: 'absolute', left: index * 90, top: index * 80, width: 340, height: 230 }}
				>
					<Window style={{ opacity: index ? 1 : 0.7 }}>
						<div
							style={{
								display: 'flex',
								alignItems: 'center',
								gap: 14,
								padding: '12px 14px',
								backgroundColor: mac.bar,
								borderBottom: `1px solid ${mac.sep}`,
								...font,
								fontSize: 16,
							}}
						>
							<Lights />
							{index ? 'Session notes' : 'Skylog'}
						</div>
						<img alt="" height={176} src={icons.sky} style={{ objectFit: 'cover' }} width={340} />
					</Window>
				</div>
			))}
		</div>
	),
	'desktop-apis/menus': () => (
		<Desktop>
			<MenuBar>
				<span style={{ fontWeight: 700 }}>Skylog</span>
				<span style={{ padding: '4px 10px', margin: '0 -10px', borderRadius: 6, backgroundColor: mac.blue }}>File</span>
				<span>Edit</span>
				<span>View</span>
				<span>Window</span>
			</MenuBar>
			<div style={{ display: 'flex', paddingLeft: 86 }}>
				<div
					style={{
						display: 'flex',
						flexDirection: 'column',
						width: 240,
						padding: 7,
						borderRadius: '0 0 12px 12px',
						backgroundColor: '#2c2d33',
						border: `1px solid ${mac.sep}`,
						fontSize: 19,
						...font,
					}}
				>
					{(
						[
							['New Session', ['cmd'], 'N'],
							['Open…', ['cmd'], 'O'],
							['Save', ['cmd'], 'S'],
							['Export…', ['shift', 'cmd'], 'E'],
						] as const
					).map(([item, mods, letter]) => (
						<div
							key={item}
							style={{
								display: 'flex',
								justifyContent: 'space-between',
								padding: '7px 12px',
								borderRadius: 7,
								backgroundColor: item === 'Save' ? mac.blue : 'transparent',
							}}
						>
							{item}
							<Shortcut color={item === 'Save' ? '#fff' : mac.dim} letter={letter} mods={[...mods]} />
						</div>
					))}
				</div>
			</div>
		</Desktop>
	),
	'desktop-apis/tray': () => (
		<Desktop>
			<MenuBar>
				<span style={{ fontWeight: 700 }}>Skylog</span>
				<span
					style={{
						marginLeft: 'auto',
						padding: '4px 10px',
						borderRadius: 6,
						backgroundColor: 'rgba(255,255,255,0.16)',
					}}
				>
					Sync
				</span>
				<span style={{ color: mac.dim }}>Tue 21:30</span>
			</MenuBar>
			<div style={{ display: 'flex', justifyContent: 'flex-end', paddingRight: 70 }}>
				<Menu items={['Sync Now', 'Last synced 21:12', 'Quit Skylog']} selected={0} width={230} />
			</div>
		</Desktop>
	),
	'desktop-apis/dialogs': () => (
		<div
			style={{
				display: 'flex',
				flexDirection: 'column',
				alignItems: 'center',
				gap: 14,
				width: 340,
				padding: '28px 26px 24px',
				borderRadius: 20,
				backgroundColor: '#2c2d33',
				border: `1px solid ${mac.sep}`,
				boxShadow: '0 24px 60px rgba(0,0,0,0.5)',
				...font,
			}}
		>
			<img alt="" height={64} src={logoTile} width={64} />
			<span style={{ fontSize: 22, fontWeight: 700 }}>Delete this session?</span>
			<span style={{ fontSize: 17, color: mac.dim, textAlign: 'center' }}>Its notes and 24 frames are removed.</span>
			<div style={{ display: 'flex', gap: 10, width: '100%', marginTop: 6 }}>
				<Button title="Cancel" width={140} />
				<Button primary title="Delete" width={140} />
			</div>
		</div>
	),
	'desktop-apis/notifications': () => (
		<Desktop>
			<MenuBar>
				<span style={{ fontWeight: 700 }}>Skylog</span>
				<span style={{ marginLeft: 'auto', color: mac.dim }}>Tue 21:30</span>
			</MenuBar>
			<div style={{ display: 'flex', justifyContent: 'flex-end', padding: 14 }}>
				<div
					style={{
						display: 'flex',
						gap: 14,
						width: 330,
						padding: 14,
						borderRadius: 18,
						backgroundColor: 'rgba(52, 53, 60, 0.96)',
						boxShadow: '0 12px 30px rgba(0,0,0,0.4)',
						...font,
					}}
				>
					<img alt="" height={44} src={logoTile} width={44} />
					<div style={{ display: 'flex', flexDirection: 'column', gap: 3, fontSize: 16 }}>
						<span style={{ fontWeight: 700 }}>Orion Nebula is up</span>
						<span style={{ color: mac.dim }}>Best seen from 21:30, altitude 38°.</span>
					</div>
				</div>
			</div>
		</Desktop>
	),
	'desktop-apis/shortcuts': () => (
		<div style={{ display: 'flex', gap: 14 }}>
			<Key mod="ctrl" />
			<Key mod="opt" />
			<Key mod="cmd" />
			<Key label="K" />
		</div>
	),
	'desktop-apis/clipboard': () => (
		<div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 24 }}>
			<div style={{ display: 'flex', gap: 14 }}>
				<Key mod="cmd" />
				<Key label="C" />
			</div>
			<div
				style={{
					display: 'flex',
					alignItems: 'center',
					gap: 12,
					padding: '12px 18px',
					borderRadius: 12,
					backgroundColor: '#2a2b31',
					border: `1.5px solid ${mac.sep}`,
					fontFamily: 'Geist Mono',
					fontSize: 19,
					color: mac.text,
				}}
			>
				RA 05h 35m, Dec −05° 23′
			</div>
		</div>
	),
	'desktop-apis/shell': () => (
		<Column gap={14}>
			{[
				['Open in browser', 'https://nitrodesktop.com'],
				['Show in Finder', '~/Pictures/Skylog'],
			].map(([action, target]) => (
				<div
					key={action}
					style={{
						display: 'flex',
						flexDirection: 'column',
						gap: 4,
						width: 380,
						padding: '14px 18px',
						borderRadius: 14,
						backgroundColor: '#2a2b31',
						border: `1.5px solid ${mac.sep}`,
						...font,
					}}
				>
					<span style={{ fontSize: 20 }}>{action}</span>
					<span style={{ fontFamily: 'Geist Mono', fontSize: 16, color: mac.dim }}>{target}</span>
				</div>
			))}
		</Column>
	),
	'desktop-apis/app': () => (
		<div
			style={{
				display: 'flex',
				alignItems: 'flex-end',
				gap: 14,
				padding: '16px 18px',
				borderRadius: 26,
				backgroundColor: 'rgba(255,255,255,0.08)',
				border: '1px solid rgba(255,255,255,0.14)',
			}}
		>
			{['#3a3b42', '#30343c'].map((tile) => (
				<div key={tile} style={{ width: 76, height: 76, borderRadius: 18, backgroundColor: tile }} />
			))}
			<div style={{ display: 'flex', position: 'relative', width: 96, height: 96 }}>
				<img alt="" height={96} src={logoTile} width={96} />
				<div
					style={{
						display: 'flex',
						position: 'absolute',
						right: -8,
						top: -8,
						alignItems: 'center',
						justifyContent: 'center',
						width: 34,
						height: 34,
						borderRadius: 17,
						backgroundColor: '#ff453a',
						fontSize: 19,
						fontWeight: 700,
						...font,
						color: '#fff',
					}}
				>
					3
				</div>
			</div>
			<div style={{ width: 76, height: 76, borderRadius: 18, backgroundColor: '#3a3b42' }} />
		</div>
	),
	'desktop-apis/interactions': () => (
		<div style={{ display: 'flex', position: 'relative', width: 420, height: 300 }}>
			<div
				style={{
					display: 'flex',
					position: 'absolute',
					left: 0,
					top: 40,
					width: 300,
					height: 240,
					alignItems: 'center',
					justifyContent: 'center',
					borderRadius: 18,
					border: `3px dashed ${colors.accent}`,
					backgroundColor: 'rgba(163,188,255,0.08)',
					fontSize: 21,
					...font,
					color: colors.accent,
				}}
			>
				Drop frames here
			</div>
			<div
				style={{
					display: 'flex',
					position: 'absolute',
					left: 230,
					top: 0,
					flexDirection: 'column',
					alignItems: 'center',
					gap: 8,
					...font,
					fontSize: 15,
				}}
			>
				<img
					alt=""
					height={110}
					src={icons.sky}
					style={{
						borderRadius: 10,
						border: '3px solid #fff',
						boxShadow: '0 16px 30px rgba(0,0,0,0.5)',
						objectFit: 'cover',
					}}
					width={150}
				/>
				<span style={{ padding: '2px 8px', borderRadius: 6, backgroundColor: mac.blue }}>orion-01.fits</span>
			</div>
		</div>
	),
	'getting-started': () => (
		<Terminal
			lines={[
				['$', 'bunx nitro-ui-macos create MyApp'],
				['$', 'cd MyApp'],
				['$', 'bun run macos:start'],
				['$', 'bun run macos'],
			]}
		/>
	),
	cli: () => (
		<Terminal
			lines={[
				['$', 'nitro-ui-macos'],
				['', 'Usage: nitro-ui-macos <command>'],
				['', '  create <AppName>'],
				['', '  init · prepare · start'],
				['', '  build · run · package'],
			]}
		/>
	),
	'macos-only-code': () => (
		<CodeCard
			file="Header.tsx"
			lines={[
				[['import', code.key], [' { Platform } '], ['from', code.key], [" 'nitro-ui-macos'", code.string]],
				[],
				[['const', code.key], [' contentPadding', code.name], [' = Platform.'], ['select', code.name], ['({']],
				[['  ios: '], ['16', code.number], [',']],
				[['  android: '], ['16', code.number], [',']],
				[['  macos: '], ['24', code.number], [',']],
				[['})']],
			]}
		/>
	),
	configuration: () => (
		<CodeCard
			file="macos/config.json"
			lines={[
				[['{']],
				[['  "name"', code.name], [': '], ['"Field Notes"', code.string], [',']],
				[['  "bundleId"', code.name], [': '], ['"com.example.fieldnotes"', code.string], [',']],
				[['  "version"', code.name], [': '], ['"1.2.0"', code.string], [',']],
				[['  "minimumMacOS"', code.name], [': '], ['"14.0"', code.string], [',']],
				[['  "icon"', code.name], [': '], ['"macos/AppIcon.icns"', code.string]],
				[['}']],
			]}
		/>
	),
	controls: () => (
		<div style={{ display: 'flex', width: 440, height: 340 }}>
			<Window>
				<div
					style={{
						display: 'flex',
						alignItems: 'center',
						padding: '14px 16px',
						backgroundColor: mac.bar,
						borderBottom: `1px solid ${mac.sep}`,
					}}
				>
					<Lights />
				</div>
				<div style={{ display: 'flex', flexDirection: 'column', gap: 22, padding: '24px 28px' }}>
					{controls['segmented-control']()}
					<Row gap={18}>
						<Box checked />
						Constellation lines
					</Row>
					{controls.slider()}
					<Row gap={16}>
						<Button title="Cancel" />
						<Button primary title="Plan session" />
					</Row>
				</div>
			</Window>
		</div>
	),
	'desktop-apis': () => (
		<Desktop>
			<MenuBar>
				<span style={{ fontWeight: 700 }}>Skylog</span>
				<span>File</span>
				<span>Edit</span>
				<span
					style={{
						marginLeft: 'auto',
						padding: '4px 10px',
						borderRadius: 6,
						backgroundColor: 'rgba(255,255,255,0.16)',
					}}
				>
					Sync
				</span>
			</MenuBar>
			<div style={{ display: 'flex', justifyContent: 'flex-end', padding: 14 }}>
				<div
					style={{
						display: 'flex',
						gap: 14,
						width: 330,
						padding: 14,
						borderRadius: 18,
						backgroundColor: 'rgba(52, 53, 60, 0.96)',
						boxShadow: '0 12px 30px rgba(0,0,0,0.4)',
						...font,
					}}
				>
					<img alt="" height={44} src={logoTile} width={44} />
					<div style={{ display: 'flex', flexDirection: 'column', gap: 3, fontSize: 16 }}>
						<span style={{ fontWeight: 700 }}>Orion Nebula is up</span>
						<span style={{ color: mac.dim }}>Best seen from 21:30.</span>
					</div>
				</div>
			</div>
			<div style={{ display: 'flex', padding: '0 0 0 30px', marginTop: 10 }}>
				<div style={{ display: 'flex', width: 230, height: 130 }}>
					<Window>
						<div style={{ display: 'flex', alignItems: 'center', padding: '10px 12px', backgroundColor: mac.bar }}>
							<Lights />
						</div>
						<img alt="" height={96} src={icons.sky} style={{ objectFit: 'cover' }} width={230} />
					</Window>
				</div>
			</div>
		</Desktop>
	),
};

type Token = readonly [text: string, color?: string];

/** A file in an editor window, from tokens so the colors match the site's code blocks. */
function CodeCard({ file, lines }: { readonly file: string; readonly lines: readonly (readonly Token[])[] }) {
	return (
		<div style={{ display: 'flex', width: 480 }}>
			<Window>
				<div
					style={{
						display: 'flex',
						alignItems: 'center',
						gap: 14,
						padding: '12px 16px',
						backgroundColor: mac.bar,
						borderBottom: `1px solid ${mac.sep}`,
						...font,
						fontSize: 15,
						color: mac.dim,
					}}
				>
					<Lights />
					{file}
				</div>
				<div
					style={{
						display: 'flex',
						flexDirection: 'column',
						gap: 6,
						padding: '16px 18px 22px',
						fontFamily: 'Geist Mono',
						fontSize: 16.5,
						color: mac.text,
					}}
				>
					{lines.map((line, index) => (
						<div key={index} style={{ display: 'flex', whiteSpace: 'pre', minHeight: 22 }}>
							{line.map(([text, color], part) => (
								<span key={part} style={{ color: color ?? mac.text }}>
									{text}
								</span>
							))}
						</div>
					))}
				</div>
			</Window>
		</div>
	);
}

const parityColors: Record<ParityStatus, string> = {
	works: '#5fd39b',
	'Mac equivalent': '#a3bcff',
	'no-op by design': '#79808c',
	missing: '#ff7b7b',
};

/** One square per spec member, as on the parity page's map. */
export function parityArt(statuses: readonly ParityStatus[]) {
	return (
		<div style={{ display: 'flex', flexWrap: 'wrap', gap: 4, width: 18 * 18 }}>
			{statuses.map((status, index) => (
				<div key={index} style={{ width: 14, height: 14, borderRadius: 3, backgroundColor: parityColors[status] }} />
			))}
		</div>
	);
}

/** The art for a docs page: its control drawn, a picture of what its API does, or the layer stack. */
export function docsArt(slugs: readonly string[]) {
	const [folder, child] = slugs;
	if (folder === 'controls' && child) return controlArt(child) ?? layersArt();
	return pages[slugs.join('/')]?.() ?? layersArt();
}
