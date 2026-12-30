import displayFont from '@fontsource-variable/funnel-display/files/funnel-display-latin-wght-normal.woff2?inline';
import sansFont from '@fontsource-variable/funnel-sans/files/funnel-sans-latin-wght-normal.woff2?inline';
import monoFont from '@fontsource-variable/geist-mono/files/geist-mono-latin-wght-normal.woff2?inline';
import { Renderer } from 'takumi-js/node';
import { ImageResponse } from 'takumi-js/response';

import { colors, logoSvg, logoTile } from './og-art';
import { site } from './site';

import type { ReactNode } from 'react';

function fontBytes(dataUrl: string) {
	return Uint8Array.from(atob(dataUrl.slice(dataUrl.indexOf(',') + 1)), (char) => char.codePointAt(0)!);
}

/** Cut a long description at a word boundary, so it fits under the title. */
function clip(text: string, max = 150) {
	if (text.length <= max) return text;
	return `${text.slice(0, text.lastIndexOf(' ', max)).replace(/[,.;:]$/, '')}…`;
}

/** The description with AppKit and UIKit class names set in the code font. */
function Description({ text }: { readonly text: string }) {
	return (
		<span style={{ fontSize: 29, lineHeight: 1.42, color: colors.muted }}>
			{clip(text)
				.split(/\b((?:NS|UI)[A-Z]\w+)\b/)
				.map((part, index) =>
					index % 2 ? (
						<span key={index} style={{ fontFamily: 'Geist Mono', fontSize: 26, color: colors.ink }}>
							{part}
						</span>
					) : (
						part
					),
				)}
		</span>
	);
}

/** Shrink long titles so a single long word (`ProgressIndicator`) stays clear of the art. */
function titleSize(title: string) {
	const longestWord = Math.max(...title.split(' ').map((word) => word.length));
	if (title.length > 30 || longestWord > 15) return 58;
	if (longestWord > 12) return 64;
	return 74;
}

let renderer: Promise<Renderer> | undefined;

function getRenderer() {
	renderer ??= (async () => {
		const instance = new Renderer();
		await instance.registerFont({ name: 'Funnel Display', data: fontBytes(displayFont) });
		await instance.registerFont({ name: 'Funnel Sans', data: fontBytes(sansFont) });
		await instance.registerFont({ name: 'Geist Mono', data: fontBytes(monoFont) });
		return instance;
	})();
	return renderer;
}

export async function renderOgImage({
	title,
	description,
	crumbs = [],
	art,
	footer,
	titleSize: size,
}: {
	readonly title: string;
	readonly description?: string;
	/** Where the page sits, after the site name: `['Docs', 'Controls']`. */
	readonly crumbs?: readonly string[];
	readonly art: ReactNode;
	/** Shown in place of the site's host at the bottom left. */
	readonly footer?: ReactNode;
	/** Overrides the size picked from the title's length. */
	readonly titleSize?: number;
}) {
	return new ImageResponse(
		<div
			style={{
				display: 'flex',
				width: '100%',
				height: '100%',
				backgroundColor: colors.background,
				backgroundImage:
					'radial-gradient(circle at 82% 46%, rgba(163, 188, 255, 0.16), rgba(163, 188, 255, 0) 46%), radial-gradient(circle at 0% 100%, rgba(199, 182, 255, 0.08), rgba(199, 182, 255, 0) 40%)',
				color: colors.ink,
				fontFamily: 'Funnel Sans',
			}}
		>
			<div style={{ display: 'flex', flexDirection: 'column', flex: 1, minWidth: 0, padding: '60px 0 56px 72px' }}>
				<div style={{ display: 'flex', alignItems: 'center', gap: 16 }}>
					<img alt="" height={48} src={logoTile} width={48} />
					<span style={{ fontFamily: 'Funnel Display', fontSize: 31, fontWeight: 600 }}>{site.name}</span>
					{crumbs.map((crumb) => (
						<span key={crumb} style={{ display: 'flex', gap: 14, fontSize: 26, color: colors.muted }}>
							<span style={{ color: colors.faint }}>/</span>
							{crumb}
						</span>
					))}
				</div>
				<div style={{ display: 'flex', flexDirection: 'column', marginTop: 'auto', gap: 20 }}>
					<span
						style={{
							fontFamily: 'Funnel Display',
							fontSize: size ?? titleSize(title),
							fontWeight: 600,
							lineHeight: 1.04,
							letterSpacing: '-0.03em',
						}}
					>
						{title}
					</span>
					{description ? <Description text={description} /> : null}
				</div>
				<div style={{ display: 'flex', alignItems: 'center', marginTop: 36, fontSize: 23, color: colors.muted }}>
					{footer ?? new URL(site.url).host}
				</div>
			</div>
			<div
				style={{
					display: 'flex',
					alignItems: 'center',
					justifyContent: 'center',
					flexShrink: 0,
					padding: '0 36px 0 28px',
				}}
			>
				{art}
			</div>
			<div style={{ display: 'flex', position: 'absolute', left: 0, right: 0, bottom: 0, height: 6 }}>
				{colors.layers.map((hue) => (
					<div key={hue} style={{ flex: 1, backgroundColor: hue }} />
				))}
			</div>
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
