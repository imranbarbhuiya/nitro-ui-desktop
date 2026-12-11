import { guides, sitePages } from './collections';

/** Where a docs page's body comes from: the collection and the file in it. */
export interface DocsEntryRef {
	readonly collection: 'guides' | 'site';
	readonly entryPath: string;
}

export function entryFor({ collection, entryPath }: DocsEntryRef) {
	return (collection === 'guides' ? guides : sitePages).get(entryPath);
}
