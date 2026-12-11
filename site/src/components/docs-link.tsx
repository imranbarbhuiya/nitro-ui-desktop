import { Link } from '@tanstack/react-router';

import { docsUrl } from '@/lib/guides';

import type { ComponentProps } from 'react';

/** A router link to a docs page from its URL, like `/docs/controls/button`, with an optional `#hash`. */
export function DocsLink({ href, ...props }: Omit<ComponentProps<'a'>, 'href'> & { readonly href: string }) {
	const [path = '', hash] = href.split('#');
	return <Link {...props} hash={hash} params={{ _splat: path.slice(docsUrl([]).length + 1) }} to="/docs/$" />;
}
