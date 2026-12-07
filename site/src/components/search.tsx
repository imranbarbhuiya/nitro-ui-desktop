import { useStaticSearch } from 'fumadocs-core/search/client';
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

import type { SharedProps } from 'fumadocs-ui/components/dialog/search';

/** Searches the index prerendered at `/api/search.json`, in the browser. */
export default function StaticSearchDialog(props: SharedProps) {
	const search = useStaticSearch({ from: '/api/search.json' });

	return (
		<SearchDialog {...search} {...props}>
			<SearchDialogOverlay />
			<SearchDialogContent>
				<SearchDialogHeader>
					<SearchDialogIcon />
					<SearchDialogInput />
					<SearchDialogClose />
				</SearchDialogHeader>
				<SearchDialogList />
			</SearchDialogContent>
		</SearchDialog>
	);
}
