import { guidePath } from './remark-guides.ts';

import { extraGuides } from '../src/lib/guides.ts';

import type { Root } from 'hast';
import type { MdxJsxFlowElementHast } from 'mdast-util-mdx-jsx';
import type { VFile } from 'vfile';

/**
 * Puts the parity map (`<ParityMap />`) above the parity document's first table. Runs on the HTML tree, so the
 * Markdown copy of the page keeps the plain tables.
 */
export function rehypeParityMap() {
	return (tree: Root, file: VFile) => {
		const repoPath = guidePath(file);
		if (!repoPath || extraGuides[repoPath]?.join('/') !== 'parity') return;
		const map: MdxJsxFlowElementHast = { type: 'mdxJsxFlowElement', name: 'ParityMap', attributes: [], children: [] };
		const firstSection = tree.children.findIndex((node) => node.type === 'element' && node.tagName === 'h2');
		tree.children.splice(firstSection === -1 ? tree.children.length : firstSection, 0, map);
	};
}
