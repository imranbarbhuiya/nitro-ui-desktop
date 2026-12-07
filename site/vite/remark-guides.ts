import path from 'node:path';

import { visit } from 'unist-util-visit';

import { rewriteGuideLink } from '../src/lib/guide-links.ts';
import { guideSlugs } from '../src/lib/guides.ts';
import { plainText } from '../src/lib/markdown-meta.ts';

import type { Heading, Root } from 'mdast';
import type { VFile } from 'vfile';

export const repoRoot = path.resolve(import.meta.dirname, '../..');

function guidePath(file: VFile) {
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
