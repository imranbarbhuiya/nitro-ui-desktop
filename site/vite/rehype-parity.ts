import { isElement, textOf, walk } from './rehype-docs.ts';
import { guidePath } from './remark-guides.ts';

import { extraGuides } from '../src/lib/guides.ts';
import { parityStatusClass, parityStatuses } from '../src/lib/parity.ts';

import type { ParityStatus } from '../src/lib/parity.ts';
import type { Element, Root } from 'hast';
import type { MdxJsxFlowElementHast } from 'mdast-util-mdx-jsx';
import type { VFile } from 'vfile';

/** The class a cell gets from its column's heading, so the tables can restack on a phone. */
const columnClass: Partial<Record<string, string>> = {
	Spec: 'pm-col-spec',
	Component: 'pm-col-spec',
	Member: 'pm-col-member',
	Status: 'pm-col-status',
	Notes: 'pm-col-notes',
};

function addClass(element: Element, name: string) {
	const names = element.properties.className;
	element.properties.className = [...(Array.isArray(names) ? names : []), name];
}

/** Names each cell after its column, colours the status cells, and counts the rows of each status. */
function markTable(table: Element) {
	const columns: (string | undefined)[] = [];
	const counts = new Map<ParityStatus, number>();
	walk(table, (row) => {
		if (row.tagName !== 'tr') return;
		const cells = row.children.filter((cell) => isElement(cell, 'th') || isElement(cell, 'td'));
		for (const [index, cell] of cells.entries()) {
			if (cell.tagName === 'th') columns[index] = columnClass[textOf(cell).trim()];
		}
	});
	walk(table, (row) => {
		if (row.tagName !== 'tr') return;
		const cells = row.children.filter((cell) => isElement(cell, 'th') || isElement(cell, 'td'));
		for (const [index, cell] of cells.entries()) {
			const name = columns[index];
			if (!name) continue;
			addClass(cell, name);
			if (name !== 'pm-col-status' || cell.tagName !== 'td') continue;
			const status = parityStatuses.find((value) => value === textOf(cell).trim());
			const code = cell.children.find((child) => isElement(child, 'code'));
			if (!status || !isElement(code)) continue;
			counts.set(status, (counts.get(status) ?? 0) + 1);
			addClass(code, 'pm-status');
			addClass(code, parityStatusClass[status]);
		}
	});
	return parityStatuses.flatMap((status) => (counts.has(status) ? [{ status, count: counts.get(status)! }] : []));
}

/**
 * On the parity document: puts the parity map (`<ParityMap />`) above the first table, and folds each package's
 * table into `<ParityTable>`, a disclosure that opens when its heading is linked to. Runs on the HTML tree, so the
 * Markdown copy of the page keeps the plain tables.
 */
export function rehypeParityMap() {
	return (tree: Root, file: VFile) => {
		const repoPath = guidePath(file);
		if (!repoPath || extraGuides[repoPath]?.join('/') !== 'parity') return;

		let heading: Element | undefined;
		for (const [index, node] of tree.children.entries()) {
			if (isElement(node, 'h2')) heading = node;
			if (!isElement(node, 'table') || !heading) continue;
			const folded: MdxJsxFlowElementHast = {
				type: 'mdxJsxFlowElement',
				name: 'ParityTable',
				attributes: [
					{ type: 'mdxJsxAttribute', name: 'anchor', value: String(heading.properties.id ?? '') },
					{ type: 'mdxJsxAttribute', name: 'name', value: textOf(heading).trim() },
					{ type: 'mdxJsxAttribute', name: 'counts', value: JSON.stringify(markTable(node)) },
				],
				children: [node],
			};
			tree.children[index] = folded;
		}

		const map: MdxJsxFlowElementHast = { type: 'mdxJsxFlowElement', name: 'ParityMap', attributes: [], children: [] };
		const firstSection = tree.children.findIndex((node) => isElement(node, 'h2'));
		tree.children.splice(firstSection === -1 ? tree.children.length : firstSection, 0, map);
	};
}
