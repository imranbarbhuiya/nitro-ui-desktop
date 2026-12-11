import type { GalleryItem } from '../src/lib/control-gallery.ts';
import type { Element, ElementContent, Root, RootContent } from 'hast';
import type { MdxJsxFlowElementHast } from 'mdast-util-mdx-jsx';

type Parent = Root | Element | MdxJsxFlowElementHast;
type Child = RootContent | ElementContent;

function isElement(node: Child | undefined, tagName?: string): node is Element {
	return node?.type === 'element' && (tagName === undefined || node.tagName === tagName);
}

function childrenOf(node: Child | Root): Child[] {
	return 'children' in node ? (node.children as Child[]) : [];
}

/** The text inside a node. */
function textOf(node: Child | Root): string {
	if (node.type === 'text') return node.value;
	return childrenOf(node)
		.map((child) => textOf(child))
		.join('');
}

/** Calls `visitor` for every element, with its parent and whether a `<pre>` is above it. */
function walk(
	node: Child | Root,
	visitor: (element: Element, parent: Parent, index: number, inPre: boolean) => void,
	inPre = false,
) {
	const children = childrenOf(node);
	// Backwards, so a visitor can replace the element it is given.
	for (let index = children.length - 1; index >= 0; index--) {
		const child = children[index];
		if (isElement(child)) visitor(child, node as Parent, index, inPre);
		const current = children[index];
		walk(current, visitor, inPre || isElement(current, 'pre'));
	}
}

export const alertTypes = ['note', 'tip', 'important', 'warning', 'caution'] as const;
const alertMarker = new RegExp(`^\\[!(${alertTypes.join('|')})\\][^\\S\\n]*\\n?`, 'i');

/** The alert a blockquote opens with (`> [!NOTE]`), after taking the marker out of it. */
function takeAlertMarker(blockquote: Element): string | undefined {
	const paragraph = blockquote.children.find((child) => isElement(child));
	if (!isElement(paragraph, 'p')) return undefined;
	const first = paragraph.children.at(0);
	if (first?.type !== 'text') return undefined;
	const match = alertMarker.exec(first.value);
	if (!match) return undefined;
	first.value = first.value.slice(match[0].length);
	if (first.value === '') paragraph.children.shift();
	// The marker on a line of its own, followed by a blank `>` line, leaves an empty paragraph behind.
	if (paragraph.children.length === 0) blockquote.children.splice(blockquote.children.indexOf(paragraph), 1);
	return match[1].toLowerCase();
}

/**
 * Turns GitHub alerts (`> [!NOTE]`, `> [!WARNING]`, …) into `<Alert type="note">`. Runs on the HTML tree, so the
 * guides stay plain Markdown and the Markdown copy of each page keeps the alert as GitHub writes it.
 */
export function alerts(tree: Root) {
	walk(tree, (element, parent, index) => {
		if (element.tagName !== 'blockquote') return;
		const type = takeAlertMarker(element);
		if (!type) return;
		const alert: MdxJsxFlowElementHast = {
			type: 'mdxJsxFlowElement',
			name: 'Alert',
			attributes: [{ type: 'mdxJsxAttribute', name: 'type', value: type }],
			children: element.children,
		};
		(parent.children as Child[])[index] = alert as Child;
	});
}

/** The longest inline code that stays on one line; anything longer may wrap. */
const atomLength = 34;

/**
 * Marks short inline code, like a package name or a flag, so it never breaks in the middle (`nitro-ui-` /
 * `macos`). Longer strings, like an error message, wrap as whole chips instead.
 */
export function inlineCode(tree: Root) {
	walk(tree, (element, _parent, _index, inPre) => {
		if (element.tagName !== 'code' || inPre) return;
		const text = textOf(element);
		if (text.length > atomLength || /\s/.test(text)) return;
		const names = element.properties.className;
		element.properties.className = [...(Array.isArray(names) ? names : []), 'nd-code-atom'];
	});
}

/**
 * Replaces the table under `## Controls` in the controls overview with `<ControlGallery>`, a card per control. The
 * guide keeps the table, which is what GitHub, npm and the Markdown copy of the page show.
 */
export function controlGallery(tree: Root) {
	const heading = tree.children.findIndex((node) => isElement(node, 'h2') && node.properties.id === 'controls');
	if (heading === -1) return;
	const index = tree.children.findIndex((node, at) => at > heading && isElement(node));
	const table = tree.children[index];
	if (!isElement(table, 'table')) return;

	const items: GalleryItem[] = [];
	walk(table, (row) => {
		if (row.tagName !== 'tr') return;
		const cells = row.children.filter((cell) => isElement(cell, 'td'));
		if (cells.length < 3) return;
		const [component, appKit, use] = cells as [Element, Element, Element];
		const link = component.children.find((child) => isElement(child, 'a'));
		if (!isElement(link) || typeof link.properties.href !== 'string') return;
		items.unshift({
			href: link.properties.href,
			name: textOf(link),
			appKit: appKit.children.map((child) => ({
				text: textOf(child),
				...(isElement(child, 'code') && { code: true }),
			})),
			use: textOf(use),
		});
	});
	if (items.length === 0) return;

	const gallery: MdxJsxFlowElementHast = {
		type: 'mdxJsxFlowElement',
		name: 'ControlGallery',
		attributes: [{ type: 'mdxJsxAttribute', name: 'items', value: JSON.stringify(items) }],
		children: [],
	};
	tree.children[index] = gallery;
}

export { isElement, textOf, walk };
export type { Child, Parent };
