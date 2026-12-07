import { toString } from 'mdast-util-to-string';
import remarkGfm from 'remark-gfm';
import remarkParse from 'remark-parse';
import { unified } from 'unified';

import type { Heading, Paragraph, Root } from 'mdast';

const parser = unified().use(remarkParse).use(remarkGfm);

export function parseMarkdown(markdown: string): Root {
	return parser.parse(markdown);
}

export function plainText(node: Heading | Paragraph) {
	return toString(node).replaceAll(/\s+/g, ' ').trim();
}

/** A guide's title (its `#` heading) and description (the first paragraph after it). */
export function guideMeta(tree: Root): { title?: string; description?: string } {
	const titleIndex = tree.children.findIndex((node) => node.type === 'heading' && node.depth === 1);
	if (titleIndex === -1) return {};
	const lead = tree.children.slice(titleIndex + 1).find((node): node is Paragraph => node.type === 'paragraph');
	return {
		title: plainText(tree.children[titleIndex] as Heading),
		description: lead ? plainText(lead) : undefined,
	};
}
