import * as Twoslash from 'fumadocs-twoslash/ui';
import { Tab, Tabs } from 'fumadocs-ui/components/tabs';
import defaultMdxComponents from 'fumadocs-ui/mdx';

import { BenchmarkChart } from './benchmark-chart';
import { ControlPreview } from './control-preview';
import { GuideCards } from './docs-index';
import { ParityMap } from './parity-map';

import type { MDXComponents } from 'mdx/types';

export function getMDXComponents(components?: MDXComponents) {
	return {
		...defaultMdxComponents,
		...Twoslash,
		Tab,
		Tabs,
		GuideCards,
		ParityMap,
		ControlPreview,
		BenchmarkChart,
		...components,
	} satisfies MDXComponents;
}

export const useMDXComponents = getMDXComponents;

declare global {
	type MDXProvidedComponents = ReturnType<typeof getMDXComponents>;
}
