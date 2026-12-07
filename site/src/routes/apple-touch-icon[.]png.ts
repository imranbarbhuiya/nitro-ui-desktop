import { createFileRoute } from '@tanstack/react-router';

import { renderIcon } from '@/lib/og.server';

/** Square: iOS rounds the corners itself. */
export const Route = createFileRoute('/apple-touch-icon.png')({
	server: { handlers: { GET: () => renderIcon({ size: 180, format: 'png', rounded: false }) } },
});
