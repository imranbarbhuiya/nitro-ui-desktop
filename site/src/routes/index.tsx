import { createFileRoute } from '@tanstack/react-router';

import { Benchmark } from '@/components/landing/benchmark';
import { DesktopApis } from '@/components/landing/desktop-apis';
import { GetStarted } from '@/components/landing/get-started';
import { Hero } from '@/components/landing/hero';
import { RealApp } from '@/components/landing/real-app';
import { SiteFooter, SiteHeader } from '@/components/landing/site-chrome';
import { FinalCta, Status } from '@/components/landing/status';
import { Workbench } from '@/components/landing/workbench';
import { canonical } from '@/lib/site';
import { homeStructuredData } from '@/lib/structured-data';

export const Route = createFileRoute('/')({
	component: Home,
	head: () => ({ links: [canonical('/')], scripts: [homeStructuredData()] }),
});

function Home() {
	return (
		<div className="nd-landing">
			<SiteHeader sections />
			<main id="content" tabIndex={-1}>
				<Hero />
				<Workbench />
				<RealApp />
				<GetStarted />
				<DesktopApis />
				<Benchmark />
				<Status />
				<FinalCta />
			</main>
			<SiteFooter />
		</div>
	);
}
