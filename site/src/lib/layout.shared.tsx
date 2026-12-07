import { Wordmark } from '@/components/logo';

import { repositoryUrl } from './guides';

import type { BaseLayoutProps } from 'fumadocs-ui/layouts/shared';

/** The docs layout's navigation: the wordmark links home, and the sidebar is the docs navigation. */
export function baseOptions(): BaseLayoutProps {
	return {
		nav: { title: <Wordmark />, url: '/' },
		githubUrl: repositoryUrl,
	};
}
