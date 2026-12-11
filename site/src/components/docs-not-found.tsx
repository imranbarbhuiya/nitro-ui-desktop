import { useLocation } from '@tanstack/react-router';
import { useSearchContext } from 'fumadocs-ui/contexts/search';
import { Search } from 'lucide-react';
import { useMemo } from 'react';

import { docsUrl } from '@/lib/guides';
import { searchDocs } from '@/lib/search';

import { DocsIndexContext, GuideCards } from './docs-index';
import { DocsArticle, DocsShell } from './docs-layout';
import { DocsLink } from './docs-link';
import { useSearchIndex } from './search';

import type { DocsIndexEntry } from './docs-index';
import type { NavNode, SearchIndex } from '@/lib/search';
import type * as PageTree from 'fumadocs-core/page-tree';

/** The pages to offer when the path is close to none of them. */
const starters = ['/docs/getting-started', '/docs/desktop-apis', '/docs/controls', '/docs/troubleshooting'];

function page(node: NavNode): PageTree.Item {
	return { type: 'page', name: node.name, url: node.url ?? docsUrl([]) };
}

function treeOf(nodes: NavNode[]): PageTree.Node[] {
	return nodes.map((node): PageTree.Node => {
		if (node.kind === 'separator') return { type: 'separator', name: node.name };
		if (node.kind === 'page') return page(node);
		return {
			type: 'folder',
			name: node.name,
			index: node.url ? page(node) : undefined,
			children: treeOf(node.children ?? []),
		};
	});
}

/** The pages whose names are closest to the last part of the path, like "Clipboard" for `/docs/clipbord`. */
function closest(index: SearchIndex, pathname: string) {
	const words =
		pathname
			.split('/')
			.findLast(Boolean)
			?.replaceAll(/[^a-z\d]+/gi, ' ') ?? '';
	return searchDocs(index, words)
		.filter((hit) => hit.type === 'page')
		.slice(0, 4)
		.map((hit) => hit.url);
}

/**
 * A docs path with no page, inside the docs layout, so the sidebar and search stay. The sidebar's pages come from
 * the search index, the one place they are listed outside a page's own data. Until it loads, the sidebar has only
 * the overview.
 */
export function DocsNotFound() {
	const { pathname } = useLocation();
	const { index } = useSearchIndex(true);
	const { setOpenSearch } = useSearchContext();

	const tree = useMemo<PageTree.Root>(
		() => ({
			name: 'Docs',
			children: index ? treeOf(index.nav) : [{ type: 'page', name: 'Overview', url: docsUrl([]) }],
		}),
		[index],
	);
	const pages = useMemo<DocsIndexEntry[]>(() => index?.pages ?? [], [index]);
	const suggestions = useMemo(() => {
		const near = index ? closest(index, pathname) : [];
		return near.length > 0 ? near : starters;
	}, [index, pathname]);

	return (
		<DocsShell tree={tree}>
			<DocsArticle>
				<div className="nd-docs-404">
					<h1>Page not found</h1>
					<p>
						<code>{pathname}</code> isn't a page in these docs. It may have moved, or the link may be wrong. Start again
						from the <DocsLink href={docsUrl([])}>overview</DocsLink>, or search.
					</p>
					<button className="nd-docs-404-search" onClick={() => setOpenSearch(true)} type="button">
						<Search aria-hidden />
						Search the docs
					</button>
					{index ? (
						<>
							<h2>{suggestions === starters ? 'Good places to start' : 'Closest pages'}</h2>
							<DocsIndexContext value={pages}>
								<GuideCards urls={suggestions} />
							</DocsIndexContext>
						</>
					) : null}
				</div>
			</DocsArticle>
		</DocsShell>
	);
}
