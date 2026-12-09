import { createFileRoute } from '@tanstack/react-router';
import { createFromSource } from 'fumadocs-core/search/server';

import { source } from '@/lib/source.server';

// Results are ranked by score, so the index leaves out Orama's sort data, about 40% of its size.
const server = createFromSource(source, { language: 'english', sort: { enabled: false } });

export const Route = createFileRoute('/api/search.json')({
	server: {
		handlers: {
			GET: async () => server.staticGET(),
		},
	},
});
