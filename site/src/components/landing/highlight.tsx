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

/**
 * A small TS/JSX highlighter for the landing page's short snippets, coloured with the layer hues. `own` names
 * the example app's components, which are marked so they don't read as library APIs.
 */
export function Code({ source, own = [] }: { readonly source: string; readonly own?: string[] }) {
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
	return <code>{out}</code>;
}
