import displayFont from '@fontsource-variable/funnel-display/files/funnel-display-latin-wght-normal.woff2?inline';
import sansFont from '@fontsource-variable/funnel-sans/files/funnel-sans-latin-wght-normal.woff2?inline';
import { Renderer } from 'takumi-js/node';
import { ImageResponse } from 'takumi-js/response';

import { site } from './site';

const colors = {
	background: '#1d2027',
	raised: '#262a33',
	line: '#343a46',
	ink: '#eceae4',
	muted: '#a0a6b1',
	layers: ['#a3bcff', '#c7b6ff', '#f2a7cb', '#f3c27c', '#8fd8c4'],
};

/** The N monogram on its tile, as in `public/favicon.svg`. `rounded: false` fills the square, for icons the OS rounds. */
function logoSvg(tile: string, rounded = true) {
	return `data:image/svg+xml;utf8,${encodeURIComponent(
		`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" rx="${rounded ? 8 : 0}" fill="${tile}"/><rect x="7.5" y="8" width="4.6" height="16" rx="1.4" fill="#eceae4"/><rect x="19.9" y="8" width="4.6" height="16" rx="1.4" fill="#eceae4"/><path d="M7.5 8 L12.1 8 L24.5 24 L19.9 24 Z" fill="#a3bcff" stroke="${tile}" stroke-width="1.5" stroke-linejoin="round" paint-order="stroke" transform="translate(-0.7 -1)"/></svg>`,
	)}`;
}

const logo = logoSvg('#2b303b');

/** The hero's idea in miniature: a window's layers lifted apart, each in its own hue. */
const layers = `data:image/svg+xml;utf8,${encodeURIComponent(
	`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 360 300">${colors.layers
		.map(
			(hue, index) =>
				`<path d="M40 ${230 - index * 44} L200 ${180 - index * 44} L320 ${230 - index * 44} L160 ${280 - index * 44} Z" fill="${hue}" fill-opacity="${index === 4 ? 0.9 : 0.14}" stroke="${hue}" stroke-width="2" stroke-linejoin="round"/>`,
		)
		.join('')}</svg>`,
)}`;

function fontBytes(dataUrl: string) {
	return Uint8Array.from(atob(dataUrl.slice(dataUrl.indexOf(',') + 1)), (char) => char.codePointAt(0)!);
}

/** Cut a long description at a word boundary, so it fits under the title. */
function clip(text: string, max = 170) {
	if (text.length <= max) return text;
	return `${text.slice(0, text.lastIndexOf(' ', max)).replace(/[,.;:]$/, '')}…`;
}

let renderer: Promise<Renderer> | undefined;

function getRenderer() {
	renderer ??= (async () => {
		const instance = new Renderer();
		await instance.registerFont({ name: 'Funnel Display', data: fontBytes(displayFont) });
		await instance.registerFont({ name: 'Funnel Sans', data: fontBytes(sansFont) });
		return instance;
	})();
	return renderer;
}

export async function renderOgImage({
	title,
	description,
	label,
}: {
	readonly title: string;
	readonly description?: string;
	readonly label?: string;
}) {
	return new ImageResponse(
		<div
			style={{
				display: 'flex',
				width: '100%',
				height: '100%',
				padding: '64px 72px',
				backgroundColor: colors.background,
				color: colors.ink,
				fontFamily: 'Funnel Sans',
			}}
		>
			<div style={{ display: 'flex', flexDirection: 'column', flex: 1 }}>
				<div style={{ display: 'flex', alignItems: 'center', gap: 18 }}>
					<img alt="" height={52} src={logo} width={52} />
					<span style={{ fontFamily: 'Funnel Display', fontSize: 34, fontWeight: 600 }}>{site.name}</span>
					{label ? <span style={{ fontSize: 28, color: colors.muted, marginLeft: 6 }}>{label}</span> : null}
				</div>
				<div style={{ display: 'flex', flexDirection: 'column', marginTop: 'auto', gap: 22, maxWidth: 780 }}>
					<span
						style={{
							fontFamily: 'Funnel Display',
							fontSize: 72,
							fontWeight: 600,
							lineHeight: 1.04,
							letterSpacing: '-0.03em',
						}}
					>
						{title}
					</span>
					{description ? (
						<span style={{ fontSize: 30, lineHeight: 1.4, color: colors.muted }}>{clip(description)}</span>
					) : null}
				</div>
				<span style={{ marginTop: 40, fontSize: 24, color: colors.muted }}>{new URL(site.url).host}</span>
			</div>
			<img alt="" height={250} src={layers} style={{ alignSelf: 'center', marginLeft: 24 }} width={300} />
		</div>,
		{
			width: 1_200,
			height: 630,
			format: 'png',
			renderer: await getRenderer(),
			headers: { 'Content-Type': 'image/png' },
		},
	);
}

/** The favicon and touch icon, drawn from the same monogram so they never drift from the SVG. */
export async function renderIcon({
	size,
	format,
	rounded,
}: {
	readonly size: number;
	readonly format: 'png' | 'ico';
	readonly rounded: boolean;
}) {
	return new ImageResponse(<img alt="" height={size} src={logoSvg('#1b1e24', rounded)} width={size} />, {
		width: size,
		height: size,
		format,
		renderer: await getRenderer(),
		headers: { 'Content-Type': format === 'ico' ? 'image/x-icon' : 'image/png' },
	});
}
