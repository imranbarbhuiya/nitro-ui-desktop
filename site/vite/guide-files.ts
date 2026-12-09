import { readdir } from 'node:fs/promises';
import path from 'node:path';

import { repoRoot } from './remark-guides.ts';

import { extraGuides, guidesDir, guideSlugs } from '../src/lib/guides.ts';

export interface GuideFile {
	/** Path relative to the repository root. */
	repoPath: string;
	absolutePath: string;
	slugs: string[];
}

/** Pages written for the site in `site/content/docs`, as paths from the repository root. */
export async function listSitePages(): Promise<{ repoPath: string; slug: string }[]> {
	const files = await readdir(path.join(import.meta.dirname, '../content/docs'), { recursive: true, encoding: 'utf8' });
	return files
		.filter((file) => file.endsWith('.mdx'))
		.map((file) => {
			const slug = file.slice(0, -'.mdx'.length).split(path.sep).join('/');
			return { repoPath: `site/content/docs/${slug}.mdx`, slug: slug === 'index' ? '' : slug };
		});
}

/** Every shipped guide, read from disk. */
export async function listGuideFiles(): Promise<GuideFile[]> {
	const inDocs = (await readdir(path.join(repoRoot, guidesDir), { recursive: true, encoding: 'utf8' }))
		.filter((file) => file.endsWith('.md'))
		.map((file) => `${guidesDir}/${file.split(path.sep).join('/')}`);
	return [...inDocs, ...Object.keys(extraGuides)]
		.toSorted((a, b) => a.localeCompare(b))
		.map((repoPath) => ({
			repoPath,
			absolutePath: path.join(repoRoot, repoPath),
			slugs: guideSlugs(repoPath)!,
		}));
}
