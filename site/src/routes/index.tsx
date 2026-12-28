import { createFileRoute } from '@tanstack/react-router';
import { useState } from 'react';

import { Benchmark } from '@/components/landing/benchmark';
import { DesktopApis } from '@/components/landing/desktop-apis';
import { GetStarted } from '@/components/landing/get-started';
import { Hero } from '@/components/landing/hero';
import { RealApp } from '@/components/landing/real-app';
import { SiteFooter, SiteHeader } from '@/components/landing/site-chrome';
import { FinalCta } from '@/components/landing/status';
import { Workbench } from '@/components/landing/workbench';
import { canonical } from '@/lib/site';
import { homeStructuredData } from '@/lib/structured-data';

import type { Desktop, Mobile } from '@/components/landing/explorer';
import type { Device } from '@/lib/devices';

export const Route = createFileRoute('/')({
	component: Home,
	head: () => ({ links: [canonical('/')], scripts: [homeStructuredData()] }),
});

function Home() {
	const [desktop, setDesktop] = useState<Desktop>('mac');
	const [mobile, setMobile] = useState<Mobile>('ios');
	const [device, setDevice] = useState<Device>('mac');
	function explore(device: Device) {
		setDevice(device);
		if (device === 'ios' || device === 'android') setMobile(device);
		else setDesktop(device);
	}

	return (
		<div className="nd-landing">
			<SiteHeader sections />
			<main id="content" tabIndex={-1}>
				<Hero onExplore={explore} />
				<Workbench desktop={desktop} device={device} mobile={mobile} onSelect={explore} />
				<RealApp desktop={desktop} onDesktop={explore} />
				<GetStarted desktop={desktop} onDesktop={explore} />
				<DesktopApis />
				<Benchmark />
				<FinalCta />
			</main>
			<SiteFooter />
		</div>
	);
}
