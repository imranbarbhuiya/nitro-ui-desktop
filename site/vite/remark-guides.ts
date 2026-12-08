import path from 'node:path';

import { visit } from 'unist-util-visit';

import { rewriteGuideLink } from '../src/lib/guide-links.ts';
import { guideSlugs } from '../src/lib/guides.ts';
import { plainText } from '../src/lib/markdown-meta.ts';

import type { Root as HastRoot } from 'hast';
import type { Heading, Root } from 'mdast';
import type { MdxJsxFlowElementHast } from 'mdast-util-mdx-jsx';
import type { VFile } from 'vfile';

export const repoRoot = path.resolve(import.meta.dirname, '../..');

export function guidePath(file: VFile) {
	if (!file.path) return undefined;
	const repoPath = path.relative(repoRoot, file.path).split(path.sep).join('/');
	return guideSlugs(repoPath) ? repoPath : undefined;
}

/**
 * Points a guide's relative links at the site or GitHub. Runs before the other plugins, so the Markdown copy of
 * each page (`/docs/<page>.md`, `llms-full.txt`) carries the same links as the page.
 */
export function remarkGuideLinks() {
	return (tree: Root, file: VFile) => {
		const repoPath = guidePath(file);
		if (!repoPath) return;
		visit(tree, (node) => {
			if (node.type === 'link' || node.type === 'definition') node.url = rewriteGuideLink(node.url, repoPath, 'link');
			else if (node.type === 'image') node.url = rewriteGuideLink(node.url, repoPath, 'image');
		});
	};
}

/**
 * Moves a guide's `#` heading out of the body, since the page renders it as the title. Runs after the heading
 * plugin, so heading IDs match the ones GitHub gives the same file.
 */
export function remarkGuideTitle() {
	return (tree: Root, file: VFile) => {
		const repoPath = guidePath(file);
		if (!repoPath) return;
		const titleIndex = tree.children.findIndex((node) => node.type === 'heading' && node.depth === 1);
		if (titleIndex === -1) file.fail(`${repoPath} must start with a "# Title" heading`);
		const [heading] = tree.children.splice(titleIndex, 1) as [Heading];
		const data = file.data as { frontmatter?: Record<string, unknown>; toc?: { depth: number }[] };
		data.frontmatter = { ...data.frontmatter, title: plainText(heading) };
		if (data.toc) data.toc = data.toc.filter((item) => item.depth > 1);
	};
}

/**
 * Puts a control's drawn preview (`<ControlPreview name="button" />`) above the first section of its guide. Runs on
 * the HTML tree, so the Markdown copy of the page and the search index stay as the guide is written.
 */
export function rehypeControlPreview() {
	return (tree: HastRoot, file: VFile) => {
		const repoPath = guidePath(file);
		const slugs = repoPath ? guideSlugs(repoPath) : undefined;
		if (slugs?.length !== 2 || slugs[0] !== 'controls') return;
		const preview: MdxJsxFlowElementHast = {
			type: 'mdxJsxFlowElement',
			name: 'ControlPreview',
			attributes: [{ type: 'mdxJsxAttribute', name: 'name', value: slugs[1] }],
			children: [],
		};
		const firstSection = tree.children.findIndex((node) => node.type === 'element' && node.tagName === 'h2');
		tree.children.splice(firstSection === -1 ? tree.children.length : firstSection, 0, preview);
	};
}
