import type { ComponentProps } from 'react';

/** The N on its tile, with its diagonal lifted off as a separate layer. Tile colours come from `--logo-tile`. */
export function LogoMark(props: ComponentProps<'svg'>) {
	return (
		<svg aria-hidden="true" viewBox="0 0 32 32" {...props}>
			<rect fill="var(--logo-tile, #1b1e24)" height="32" rx="8" width="32" />
			<rect fill="#eceae4" height="16" rx="1.4" width="4.6" x="7.5" y="8" />
			<rect fill="#eceae4" height="16" rx="1.4" width="4.6" x="19.9" y="8" />
			<path
				d="M7.5 8 L12.1 8 L24.5 24 L19.9 24 Z"
				fill="#a3bcff"
				paintOrder="stroke"
				stroke="var(--logo-tile, #1b1e24)"
				strokeLinejoin="round"
				strokeWidth="1.5"
				transform="translate(-0.7 -1)"
			/>
		</svg>
	);
}

export function Wordmark() {
	return (
		<span className="nd-wordmark">
			<LogoMark className="nd-wordmark-mark" />
			NitroUI Desktop
		</span>
	);
}
