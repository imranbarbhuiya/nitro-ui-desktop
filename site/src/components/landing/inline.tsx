import { Fragment } from 'react';

/** Renders text with `backticks` as inline code. */
export function Inline({ text }: { text: string }) {
	return text
		.split('`')
		.map((part, index) =>
			index % 2 === 1 ? <code key={index}>{part}</code> : <Fragment key={index}>{part}</Fragment>,
		);
}

/** "`A`", "`A` and `B`", "`A`, `B` and `C`". */
export function listOf(names: string[]) {
	const quoted = names.map((name) => `\`${name}\``);
	return quoted.length <= 1 ? (quoted[0] ?? '') : `${quoted.slice(0, -1).join(', ')} and ${quoted.at(-1)}`;
}
