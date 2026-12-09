/**
 * Checks the shipped guides before a build: every guide is in the sidebar, starts with a title and a description,
 * and every relative link (and its #anchor) points at a file and heading that exist. Exits non-zero on any error.
 */
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';

import GithubSlugger from 'github-slugger';
import { toString } from 'mdast-util-to-string';
import { visit } from 'unist-util-visit';

import { guideSlugs, sidebarPaths } from '../src/lib/guides.ts';
import { guideMeta, parseMarkdown } from '../src/lib/markdown-meta.ts';
import { listGuideFiles, listSitePages } from '../vite/guide-files.ts';
import { repoRoot } from '../vite/remark-guides.ts';

import type { Root } from 'mdast';

const errors: string[] = [];
const warnings: string[] = [];
const external = /^[a-z][a-z\d+.-]*:/i;

const anchorCache = new Map<string, Set<string>>();

/** The heading IDs GitHub (and the site) give a Markdown file. */
async function anchorsOf(repoPath: string, tree?: Root): Promise<Set<string>> {
	const cached = anchorCache.get(repoPath);
	if (cached) return cached;
	const root = tree ?? parseMarkdown(await readFile(path.join(repoRoot, repoPath), 'utf8'));
	const slugger = new GithubSlugger();
	const anchors = new Set<string>();
	visit(root, 'heading', (heading) => {
		anchors.add(slugger.slug(toString(heading)));
	});
	anchorCache.set(repoPath, anchors);
	return anchors;
}

const guides = await listGuideFiles();
const listed = sidebarPaths();
const seen = new Map<string, string>();

for (const guide of guides) {
	const url = guide.slugs.join('/');
	const other = seen.get(url);
	if (other) errors.push(`${guide.repoPath} and ${other} both map to /docs/${url}`);
	seen.set(url, guide.repoPath);
	if (!listed.has(url)) {
		errors.push(`${guide.repoPath} (/docs/${url}) is not in the sidebar, add it in site/src/lib/guides.ts`);
	}

	const tree = parseMarkdown(await readFile(guide.absolutePath, 'utf8'));
	const { title, description } = guideMeta(tree);
	if (!title) errors.push(`${guide.repoPath} must start with a "# Title" heading`);
	if (!description) errors.push(`${guide.repoPath} needs a description paragraph after its title`);

	const ownAnchors = await anchorsOf(guide.repoPath, tree);
	const links: { href: string; line: number }[] = [];
	visit(tree, (node) => {
		if (node.type !== 'link' && node.type !== 'definition' && node.type !== 'image') return;
		if (external.test(node.url) || node.url.startsWith('/')) return;
		links.push({ href: node.url, line: node.position?.start.line ?? 0 });
	});

	for (const { href, line } of links) {
		const where = `${guide.repoPath}:${line}`;
		const [target = '', anchor] = href.split('#');
		if (!target) {
			if (anchor && !ownAnchors.has(anchor)) {
				errors.push(`${where} links to #${anchor}, which is not a heading in this file`);
			}
			continue;
		}
		const targetPath = path.posix.normalize(path.posix.join(path.posix.dirname(guide.repoPath), decodeURI(target)));
		if (!existsSync(path.join(repoRoot, targetPath))) {
			errors.push(`${where} links to ${href}, but ${targetPath} doesn't exist`);
			continue;
		}
		if (anchor && targetPath.endsWith('.md') && !(await anchorsOf(targetPath)).has(anchor)) {
			errors.push(`${where} links to ${href}, but ${targetPath} has no #${anchor} heading`);
		}
		if (targetPath.endsWith('.md') && !guideSlugs(targetPath)) {
			warnings.push(`${where} links to ${targetPath}, which isn't a docs page; the site links to it on GitHub`);
		}
	}
}

const sitePages = new Set((await listSitePages()).map((page) => page.slug));
for (const url of listed) {
	if (sitePages.has(url)) continue;
	if (!seen.has(url)) warnings.push(`the sidebar lists /docs/${url}, but no guide maps to it`);
}

for (const warning of warnings) console.warn(`warning: ${warning}`);
for (const error of errors) console.error(`error: ${error}`);
if (errors.length > 0) {
	console.error(`\n${errors.length} docs ${errors.length === 1 ? 'problem' : 'problems'} found.`);
	process.exit(1);
}
console.log(`Checked ${guides.length} guides.`);
