import type { ReactNode } from 'react';

const keywords = new Set([
	'import',
	'from',
	'const',
	'let',
	'if',
	'else',
	'return',
	'await',
	'async',
	'export',
	'function',
	'null',
	'true',
	'false',
	'new',
	'type',
]);

const token =
	/(\/\/[^\n]*)|('(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*")|(<\/?)([A-Z][\w.]*)|\b(\d+(?:\.\d+)?)\b|\b([A-Za-z_]\w*)\b(?=\s*\()|\b([A-Za-z_]\w*)\b/g;

/** `source` as highlighted spans. `own` names the example app's components, marked so they don't read as library APIs. */
function highlight(source: string, own: readonly string[]) {
	const out: ReactNode[] = [];
	let last = 0;
	let index = 0;
	const push = (className: string | undefined, text: string) => {
		out.push(
			className ? (
				<span className={className} key={index++}>
					{text}
				</span>
			) : (
				text
			),
		);
	};
	for (const match of source.matchAll(token)) {
		if (match.index > last) push(undefined, source.slice(last, match.index));
		const [, comment, string, bracket, tag, number, call, word] = match;
		if (comment) push('c', comment);
		else if (string) push('s', string);
		else if (tag) {
			push(undefined, bracket);
			push(own.includes(tag) ? 'tg own' : 'tg', tag);
		} else if (number) push('n', number);
		else if (call) push(keywords.has(call) ? 'k' : 'f', call);
		else if (word) push(keywords.has(word) ? 'k' : undefined, word);
		last = match.index + match[0].length;
	}
	if (last < source.length) push(undefined, source.slice(last));
	return out;
}

/** A small TS/JSX highlighter for the landing page's short snippets, coloured with the layer hues. */
export function Code({ source, own = [] }: { readonly source: string; readonly own?: readonly string[] }) {
	return <code>{highlight(source, own)}</code>;
}

/**
 * The same, one element per line, so a line can be pointed at: `hit` is the line a scene's callback just ran, and
 * `beat` changes each time it runs, so the same line can flash twice in a row.
 */
export function CodeLines({
	source,
	hit,
	beat,
}: {
	readonly source: string;
	readonly hit?: number;
	readonly beat?: number;
}) {
	return (
		<code>
			{source.split('\n').map((line, index) => (
				<span className={index === hit ? 'cl hit' : 'cl'} key={index === hit ? `${index}-${beat}` : index}>
					{highlight(line, [])}
					{'\n'}
				</span>
			))}
		</code>
	);
}

/**
 * The line of `source` a log line is about: the one sharing the most of its names. A scene logs what its callback
 * received, such as `onClick → sync()`, and the example's code has that name on one line.
 */
export function lineFor(source: string, logged: string) {
	const names = logged.match(/[A-Za-z_]\w{3,}/g) ?? [];
	let best: number | undefined;
	let most = 0;
	for (const [index, line] of source.split('\n').entries()) {
		const score = names.reduce((sum, name) => (line.includes(name) ? sum + name.length : sum), 0);
		if (score > most) {
			most = score;
			best = index;
		}
	}
	return best;
}
