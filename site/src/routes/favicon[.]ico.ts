import { createFileRoute } from '@tanstack/react-router';

import { renderIcon } from '@/lib/og.server';

export const Route = createFileRoute('/favicon.ico')({
	server: { handlers: { GET: () => renderIcon({ size: 32, format: 'ico', rounded: true }) } },
});
