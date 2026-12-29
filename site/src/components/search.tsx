import {
	SearchDialog,
	SearchDialogClose,
	SearchDialogContent,
	SearchDialogHeader,
	SearchDialogIcon,
	SearchDialogInput,
	SearchDialogList,
	SearchDialogOverlay,
} from 'fumadocs-ui/components/dialog/search';
import { useEffect, useMemo, useState } from 'react';

import { loadSearchIndex, searchDocs } from '@/lib/search';

import type { SearchHit, SearchIndex } from '@/lib/search';
import type { SharedProps } from 'fumadocs-ui/components/dialog/search';

/** Where most readers are headed, shown before anything is typed. Named as the sidebar names them. */
const suggested: SearchHit[] = [
	{ url: '/docs/getting-started', content: 'Getting started', group: 'Start' },
	{ url: '/docs/cli', content: 'CLI reference', group: 'Start' },
	{ url: '/docs/desktop-apis', content: 'Desktop APIs', group: 'API' },
	{ url: '/docs/controls', content: 'Controls', group: 'API' },
	{ url: '/docs/troubleshooting', content: 'Troubleshooting', group: 'Reference' },
].map(({ url, content, group }) => ({ id: `suggested ${url}`, url, type: 'page', content, breadcrumbs: [group] }));

/** The index once it has loaded; it is fetched the first time the dialog opens. */
export function useSearchIndex(wanted: boolean) {
	const [index, setIndex] = useState<SearchIndex>();
	const [error, setError] = useState<Error>();
	useEffect(() => {
		if (!wanted || index) return undefined;
		let current = true;
		const load = async () => {
			try {
				const loaded = await loadSearchIndex();
				if (!current) return;
				setIndex(loaded);
				setError(undefined);
			} catch (error_) {
				if (current) setError(error_ instanceof Error ? error_ : new Error(String(error_)));
			}
		};
		void load();
		return () => {
			current = false;
		};
	}, [wanted, index]);
	return { index, error };
}

/** Searches the index prerendered at `/api/search.json`, in the browser. */
export default function StaticSearchDialog(props: SharedProps) {
	const [search, setSearch] = useState('');
	const { index, error } = useSearchIndex(props.open);
	const query = search.trim();
	const results = useMemo(() => (index && query ? searchDocs(index, query) : undefined), [index, query]);

	return (
		<SearchDialog
			error={error}
			isLoading={query !== '' && !index && !error}
			onSearchChange={setSearch}
			search={search}
			{...props}
		>
			<SearchDialogOverlay />
			<SearchDialogContent>
				<SearchDialogHeader>
					<SearchDialogIcon />
					<SearchDialogInput />
					<SearchDialogClose />
				</SearchDialogHeader>
				{query === '' ? <p className="nd-search-hint">Suggested</p> : null}
				<SearchDialogList defaultItems={suggested} items={query === '' ? suggested : (results ?? null)} />
			</SearchDialogContent>
		</SearchDialog>
	);
}
