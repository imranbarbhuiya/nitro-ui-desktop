import { createFileRoute } from '@tanstack/react-router';

import { extraGuides } from '@/lib/guides';
import { parseParity } from '@/lib/parity';
import { source } from '@/lib/source.server';

import type { NavNode, SearchIndex, SearchPage, SearchSection } from '@/lib/search';
import type { DocsPage } from '@/lib/source.server';
import type * as PageTree from 'fumadocs-core/page-tree';

const name = (node: { name?: unknown }) => (typeof node.name === 'string' ? node.name : '');

/** The sidebar as plain data, and the group each page is in. */
function navOf(nodes: readonly PageTree.Node[], groups: Map<string, string>, group = ''): NavNode[] {
	let current = group;
	return nodes.map((node): NavNode => {
		if (node.type === 'separator') {
			current = name(node);
			return { kind: 'separator', name: current };
		}
		if (node.type === 'page') {
			groups.set(node.url, current);
			return { kind: 'page', name: name(node), url: node.url };
		}
		if (node.index) groups.set(node.index.url, current);
		return {
			kind: 'folder',
			name: name(node),
			url: node.index?.url,
			children: navOf(node.children, groups, name(node)),
		};
	});
}

/** Markup is not something to search for: an alert's marker (`[!NOTE]`), a table's pipes and rules, code ticks. */
const clean = (text: string) =>
	text
		.replaceAll(/\[!(?:note|tip|important|warning|caution)\]/gi, ' ')
		.replaceAll(/\||`|\*\*|-{3,}/g, ' ')
		.replaceAll(/\s+/g, ' ')
		.trim();

/**
 * The parity document has one row per spec member, which would be most of the index. Its sections keep only each
 * member's name, so a search for one still lands on its package's table; the notes are left to the page's own filter.
 */
async function paritySections(page: DocsPage): Promise<SearchSection[] | undefined> {
	if (extraGuides[page.data.sourcePath]?.join('/') !== 'parity') return undefined;
	const rows = parseParity(await page.data.getText('raw'), page.data.sourcePath);
	const { headings } = await page.data.structuredData();
	return [...new Set(rows.map((row) => row.package))].map((packageName) => [
		headings.find((heading) => heading.content === packageName)?.id ?? '',
		packageName,
		[
			...new Set(
				rows
					.filter((row) => row.package === packageName)
					.map((row) => (row.member ? `${row.spec}.${row.member}` : row.spec)),
			),
		].join(' '),
	]);
}

async function sectionsOf(page: DocsPage): Promise<SearchSection[]> {
	const { headings, contents } = await page.data.structuredData();
	// The text before the first heading. A guide's own `#` title is a heading here too: its text is the page's lead.
	const intro: SearchSection = ['', '', ''];
	const sections = [intro];
	const byId = new Map<string, SearchSection>();
	for (const heading of headings) {
		const text = clean(heading.content);
		const section: SearchSection = text === page.data.title ? intro : [heading.id, text, ''];
		byId.set(heading.id, section);
		if (section !== intro) sections.push(section);
	}
	for (const { heading, content } of contents) {
		const section = (heading === undefined ? undefined : byId.get(heading)) ?? intro;
		section[2] = `${section[2]} ${clean(content)}`.trim();
	}
	if (intro[2] === '') intro[2] = clean(page.data.description ?? '');
	return sections.filter(([, heading, text]) => heading !== '' || text !== '');
}

async function buildIndex(): Promise<SearchIndex> {
	const groups = new Map<string, string>();
	const nav = navOf(source.getPageTree().children, groups);
	// One page at a time: in development each page compiles when its text is first asked for, and compiling them all
	// at once can run past the dev server's time limit for a single module.
	const pages: SearchPage[] = [];
	for (const page of source.getPages()) {
		pages.push({
			url: page.url,
			title: page.data.title,
			description: page.data.description,
			group: groups.get(page.url) || undefined,
			sections: (await paritySections(page)) ?? (await sectionsOf(page)),
		});
	}
	// In sidebar order, so pages that match equally well come out in the order the docs list them.
	const order = [...groups.keys()];
	return { nav, pages: pages.toSorted((a, b) => order.indexOf(a.url) - order.indexOf(b.url)) };
}

let index: Promise<SearchIndex> | undefined;

export const Route = createFileRoute('/api/search.json')({
	server: {
		handlers: {
			GET: async () => {
				index ??= buildIndex();
				return Response.json(await index);
			},
		},
	},
});
