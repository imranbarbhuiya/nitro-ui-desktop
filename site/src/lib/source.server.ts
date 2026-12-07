import { llms, loader } from 'fumadocs-core/source';

import { guides, sitePages } from './collections';
import { rewriteGuideMarkdown } from './guide-links';
import { folders, guidesDir, guidesPackage, guideSlugs, sidebar } from './guides';
import { guideMeta, parseMarkdown } from './markdown-meta';
import { docsRoute, site } from './site';

import type { MetaData, PageData, StaticSource, VirtualFile } from 'fumadocs-core/source';

type Entry = (typeof guides.entries)[number];

interface DocsPageData extends PageData {
	title: string;
	entry: Entry;
	/** The entry's path in its collection, to find its body on the client. */
	entryPath: string;
	collection: 'guides' | 'site';
	/** The file the page renders, relative to the repository root. */
	sourcePath: string;
	structuredData: Entry['structuredData'];
	getText: Entry['getText'];
	load: Entry['load'];
}

function pageData(
	entry: Entry,
	collection: DocsPageData['collection'],
	sourcePath: string,
	meta: { title: string; description?: string },
): DocsPageData {
	return {
		...meta,
		entry,
		entryPath: entry.info.path,
		collection,
		sourcePath,
		structuredData: entry.structuredData,
		getText: entry.getText,
		load: entry.load,
	};
}

/** Guides carry no frontmatter: the title and description come from the `#` heading and the first paragraph. */
async function guideFiles(): Promise<VirtualFile<{ pageData: DocsPageData; metaData: MetaData }>[]> {
	return Promise.all(
		guides.entries.map(async (entry) => {
			const repoPath = `${guidesPackage}/${entry.info.path}`;
			const slugs = guideSlugs(repoPath);
			if (!slugs?.length) throw new Error(`${repoPath} has no docs URL`);
			const { title, description } = guideMeta(parseMarkdown(await entry.getText('raw')));
			if (!title) throw new Error(`${repoPath} must start with a "# Title" heading`);
			const isIndex = repoPath.startsWith(`${guidesDir}/`) && repoPath.endsWith('/index.md');
			return {
				type: 'page' as const,
				path: `${slugs.join('/')}${isIndex ? '/index' : ''}.md`,
				data: pageData(entry, 'guides', repoPath, { title, description }),
			};
		}),
	);
}

function sitePageFiles(): VirtualFile<{ pageData: DocsPageData; metaData: MetaData }>[] {
	return sitePages.entries.map((entry) => {
		const { title, description } = entry as Entry & { title?: string; description?: string };
		if (!title) throw new Error(`site/content/docs/${entry.info.path} needs a title in its frontmatter`);
		return {
			type: 'page' as const,
			path: entry.info.path,
			data: pageData(entry, 'site', `site/content/docs/${entry.info.path}`, { title, description }),
		};
	});
}

function metaFiles(): VirtualFile<{ pageData: DocsPageData; metaData: MetaData }>[] {
	return [
		{
			type: 'meta',
			path: 'meta.json',
			data: { title: 'Docs', pages: sidebar.flatMap((group) => [`---${group.title}---`, ...group.pages]) },
		},
		...Object.entries(folders).flatMap(([folder, meta]) =>
			meta
				? [
						{
							type: 'meta' as const,
							path: `${folder}/meta.json`,
							// Leaving `index` out makes the folder's own page its link.
							data: { title: meta.title, pages: meta.pages.filter((page) => page !== 'index'), defaultOpen: true },
						},
					]
				: [],
		),
	];
}

const files: StaticSource<{ pageData: DocsPageData; metaData: MetaData }> = {
	files: [...(await guideFiles()), ...sitePageFiles(), ...metaFiles()],
};

export const source = loader({
	source: files,
	baseUrl: docsRoute,
});

export type DocsPage = NonNullable<ReturnType<typeof source.getPage>>;

export const docsLlms = llms(source, {
	// The processed Markdown of a guide still starts with its `#` heading.
	renderPage: async (page) => {
		const text = (await page.data.getText('processed')).replace(/^# .*\n+/, '');
		const body = page.data.collection === 'guides' ? rewriteGuideMarkdown(text, page.data.sourcePath, site.url) : text;
		return `# ${page.data.title}\n\nSource: ${new URL(page.url, site.url).href}\n\n${body}`;
	},
});
