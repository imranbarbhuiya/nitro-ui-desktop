import { llms, loader } from 'fumadocs-core/source';

import { guides, sitePages } from './collections';
import { rewriteGuideMarkdown } from './guide-links';
import { descriptions, folders, guidesDir, guidesPackage, guideSlugs, navTitles, sidebar } from './guides';
import { guideMeta, parseMarkdown } from './markdown-meta';
import { docsRoute, site } from './site';
import { markdownUrl } from './urls';

import type * as PageTree from 'fumadocs-core/page-tree';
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
				data: pageData(entry, 'guides', repoPath, { title, description: descriptions[repoPath] ?? description }),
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
							// Leaving `index` out makes the folder's own page its link. Closed folders keep Reference in view;
							// the folder holding the current page still opens.
							data: { title: meta.title, pages: meta.pages.filter((page) => page !== 'index') },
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
	pageTree: {
		transformers: [
			{
				// A page with a long title gets its short name in the sidebar and in the previous and next links.
				file(node) {
					const name = navTitles[node.url.slice(docsRoute.length + 1)];
					return name ? { ...node, name } : node;
				},
			},
		],
	},
});

export type DocsPage = NonNullable<ReturnType<typeof source.getPage>>;

export const docsLlms = llms(source, {
	// The processed Markdown of a guide still starts with its `#` heading.
	renderPage: async (page) => {
		const text = (await page.data.getText('processed')).replace(/^# .*\n+/, '');
		const body = rewriteGuideMarkdown(text, page.data.sourcePath, site.url);
		return `# ${page.data.title}\n\nSource: ${new URL(page.url, site.url).href}\n\n${body}`;
	},
});

/**
 * `/llms.txt` in the llmstxt.org shape: the site's name, a one-line summary, then a section per sidebar group with
 * links to each page's Markdown copy.
 */
export function llmsIndex() {
	const sections: { title: string; items: string[] }[] = [];
	const add = (item: PageTree.Item) => {
		const page = source.getNodePage(item);
		if (!page) return;
		if (sections.length === 0) sections.push({ title: 'Docs', items: [] });
		const link = `[${page.data.title}](${new URL(markdownUrl(page.slugs), site.url).href})`;
		sections.at(-1)?.items.push(page.data.description ? `- ${link}: ${page.data.description}` : `- ${link}`);
	};
	const walk = (nodes: readonly PageTree.Node[]) => {
		for (const node of nodes) {
			if (node.type === 'separator') {
				sections.push({ title: typeof node.name === 'string' ? node.name : 'Docs', items: [] });
			} else if (node.type === 'page') {
				add(node);
			} else {
				if (node.index) add(node.index);
				walk(node.children);
			}
		}
	};
	walk(source.getPageTree().children);
	return [
		`# ${site.name}`,
		'',
		`> ${site.description}`,
		'',
		`Each link below is the page as Markdown. [llms-full.txt](${site.url}/llms-full.txt) has every page in one file.`,
		...sections.flatMap((section) =>
			section.items.length > 0 ? ['', `## ${section.title}`, '', ...section.items] : [],
		),
		'',
		'## Optional',
		'',
		`- [nitro-ui-macos on npm](${site.npm.macos}): The macOS target and its CLI.`,
		`- [nitro-ui-windows on npm](${site.npm.windows}): The Windows target and its CLI.`,
		`- [nitro-ui-desktop on npm](${site.npm.desktop}): The desktop APIs and AppKit controls.`,
		`- [Benchmark](${site.bench}): The method, raw samples and how to run it.`,
		'',
	].join('\n');
}
