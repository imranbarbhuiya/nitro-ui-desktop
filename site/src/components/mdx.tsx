import * as Twoslash from 'fumadocs-twoslash/ui';
import { Tab, Tabs } from 'fumadocs-ui/components/tabs';
import defaultMdxComponents from 'fumadocs-ui/mdx';

import { Alert } from './alert';
import { BenchmarkChart } from './benchmark-chart';
import { ControlGallery, ControlPreview } from './control-preview';
import { GuideCards, QuickStart, QuickStep } from './docs-index';
import { ParityMap, ParityTable } from './parity-map';
import { PopupContent, PopupTrigger } from './twoslash';

import type { MDXComponents } from 'mdx/types';

export function getMDXComponents() {
	return {
		...defaultMdxComponents,
		...Twoslash,
		PopupContent,
		PopupTrigger,
		Tab,
		Tabs,
		Alert,
		GuideCards,
		QuickStart,
		QuickStep,
		ParityMap,
		ParityTable,
		ControlGallery,
		ControlPreview,
		BenchmarkChart,
	} satisfies MDXComponents;
}

declare global {
	type MDXProvidedComponents = ReturnType<typeof getMDXComponents>;
}
