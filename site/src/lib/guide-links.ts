import path from 'node:path';

import { visit } from 'unist-util-visit';

import { docsUrl, githubBlobUrl, githubRawUrl, guideSlugs } from './guides.ts';
import { parseMarkdown } from './markdown-meta.ts';

const external = /^[a-z][a-z\d+.-]*:/i;

/** Rewrite a link in a guide: other guides become site URLs, other repository files and folders become GitHub URLs. */
export function rewriteGuideLink(url: string, fromRepoPath: string, kind: 'link' | 'image'): string {
	if (external.test(url) || url.startsWith('#') || url.startsWith('/')) return url;
	const hashIndex = url.indexOf('#');
	const target = hashIndex === -1 ? url : url.slice(0, hashIndex);
	const hash = hashIndex === -1 ? '' : url.slice(hashIndex);
	const repoPath = path.posix.normalize(path.posix.join(path.posix.dirname(fromRepoPath), decodeURI(target)));
	if (kind === 'image') return githubRawUrl(repoPath);
	const slugs = guideSlugs(repoPath);
	if (slugs) return docsUrl(slugs) + hash;
	// GitHub redirects a blob URL of a folder to its tree view.
	return githubBlobUrl(repoPath) + hash;
}

/**
 * The same rewrite on a page's Markdown text, for its Markdown copy. Only the URLs change; the rest of the text is
 * kept byte for byte. `origin` makes site links absolute, those a page already has as `/docs/...` too.
 */
export function rewriteGuideMarkdown(markdown: string, fromRepoPath: string, origin: string): string {
	const edits: { start: number; end: number; text: string }[] = [];
	visit(parseMarkdown(markdown), (node) => {
		if (node.type !== 'link' && node.type !== 'definition' && node.type !== 'image') return;
		const start = node.position?.start.offset;
		const end = node.position?.end.offset;
		if (start === undefined || end === undefined) return;
		let url = rewriteGuideLink(node.url, fromRepoPath, node.type === 'image' ? 'image' : 'link');
		if (url.startsWith('/')) url = new URL(url, origin).href;
		if (url === node.url) return;
		const source = markdown.slice(start, end);
		const at = source.lastIndexOf(node.url);
		if (at === -1) return;
		edits.push({ start: start + at, end: start + at + node.url.length, text: url });
	});
	let out = markdown;
	for (const edit of edits.toSorted((a, b) => b.start - a.start)) {
		out = out.slice(0, edit.start) + edit.text + out.slice(edit.end);
	}
	return out;
}
