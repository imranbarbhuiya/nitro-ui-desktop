import { createFileRoute } from '@tanstack/react-router';

import { Benchmark } from '@/components/landing/benchmark';
import { DemoVideo } from '@/components/landing/demo-video';
import { DesktopApis } from '@/components/landing/desktop-apis';
import { GetStarted } from '@/components/landing/get-started';
import { Hero } from '@/components/landing/hero';
import { SiteFooter, SiteHeader } from '@/components/landing/site-chrome';
import { WhereItRuns } from '@/components/landing/where-it-runs';
import { canonical } from '@/lib/site';
import { homeStructuredData } from '@/lib/structured-data';

export const Route = createFileRoute('/')({
	component: Home,
	head: () => ({ links: [canonical('/')], scripts: [homeStructuredData()] }),
});

function Home() {
	return (
		<div className="nd-landing">
			<SiteHeader />
			<main id="content" tabIndex={-1}>
				<Hero />
				<DemoVideo />
				<GetStarted />
				<DesktopApis />
				<Benchmark />
				<WhereItRuns />
			</main>
			<SiteFooter />
		</div>
	);
}
