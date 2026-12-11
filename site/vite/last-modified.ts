import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

import { listGuideFiles, listSitePages } from './guide-files.ts';
import { repoRoot } from './remark-guides.ts';

import type { Plugin } from 'vite';

const run = promisify(execFile);
const moduleId = 'virtual:last-modified';
/** The key the home page is dated under: its route file, from the repository root. */
const homeSource = 'site/src/routes/index.tsx';
const resolvedId = `\0${moduleId}`;

async function git(...args: string[]) {
	return (await run('git', args, { cwd: repoRoot })).stdout.trim();
}

/** The date `repoPath` last changed at `revision`, as `YYYY-MM-DD`, or `undefined` when it didn't exist yet. */
async function changedOn(revision: string, repoPath: string) {
	return (await git('log', '-1', '--format=%cs', revision, '--', repoPath)) || undefined;
}

async function load(): Promise<Record<string, string>> {
	let tag: string;
	try {
		tag = await git('describe', '--tags', '--abbrev=0', '--match', 'v*');
	} catch {
		// A shallow clone has no tags or history: the sitemap leaves the dates out.
		return {};
	}
	const [guides, sitePages] = await Promise.all([listGuideFiles(), listSitePages()]);
	const dated = await Promise.all([
		// The site shows the latest release's guides, so they're dated as of that tag.
		...guides.map(async ({ repoPath }) => [repoPath, await changedOn(tag, repoPath)] as const),
		...sitePages.map(async ({ repoPath }) => [repoPath, await changedOn('HEAD', repoPath)] as const),
		// The home page is its route and the components it is made of.
		(async () => {
			const date = await git('log', '-1', '--format=%cs', 'HEAD', '--', homeSource, 'site/src/components/landing');
			return [homeSource, date || undefined] as const;
		})(),
	]);
	return Object.fromEntries(dated.filter((entry): entry is [string, string] => entry[1] !== undefined));
}

/**
 * `virtual:last-modified`: when each docs page's source file last changed, keyed by its path from the repository
 * root, for the sitemap's `<lastmod>`.
 */
export function lastModified(): Plugin {
	let loaded: Promise<Record<string, string>> | undefined;
	return {
		name: 'last-modified',
		resolveId(id) {
			return id === moduleId ? resolvedId : undefined;
		},
		async load(id) {
			if (id !== resolvedId) return undefined;
			loaded ??= load();
			return `export default ${JSON.stringify(await loaded)};`;
		},
	};
}
