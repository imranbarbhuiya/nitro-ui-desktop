import { Link, useRouter } from '@tanstack/react-router';
import { ThemeSwitch } from 'fumadocs-ui/layouts/shared/slots/theme-switch';
import { useEffect } from 'react';
import project from 'virtual:project-data';

import { LogoMark } from '@/components/logo';
import { repositoryUrl } from '@/lib/guides';
import { site } from '@/lib/site';

/**
 * Most visitors go to the docs next, and a docs page renders only once its code has loaded. Fetch it when the
 * browser is idle rather than with the page, so it never competes with what the visitor is looking at.
 */
function usePreloadDocs() {
	const router = useRouter();
	useEffect(() => {
		const connection = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection;
		if (connection?.saveData) return;
		const preload = async () => {
			try {
				await router.preloadRoute({ to: '/docs/$', params: { _splat: '' } });
			} catch {
				// A failed preload costs nothing: the link still loads the page when it is followed.
			}
		};
		if ('requestIdleCallback' in window) {
			const handle = requestIdleCallback(preload, { timeout: 6_000 });
			return () => cancelIdleCallback(handle);
		}
		const timer = setTimeout(preload, 3_000);
		return () => clearTimeout(timer);
	}, [router]);
}

function GitHubMark() {
	return (
		<svg aria-hidden="true" fill="currentColor" height="19" viewBox="0 0 16 16" width="19">
			<path d="M8 .2a8 8 0 0 0-2.53 15.59c.4.07.55-.17.55-.38v-1.33c-2.23.48-2.7-1.07-2.7-1.07-.36-.92-.89-1.17-.89-1.17-.73-.5.05-.49.05-.49.8.06 1.23.83 1.23.83.72 1.22 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82a7.6 7.6 0 0 1 4 0c1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48v2.2c0 .21.15.46.55.38A8 8 0 0 0 8 .2Z" />
		</svg>
	);
}

/**
 * The bar across the top of the landing page. `sections` adds the links to its sections and the theme switch. The
 * 404 page has neither: it is served without JavaScript, so a switch there would do nothing.
 */
export function SiteHeader({ sections = false }: { readonly sections?: boolean }) {
	usePreloadDocs();
	return (
		<header className="top-bar">
			<div className="wrap top">
				<a className="skip" href="#content">
					Skip to content
				</a>
				<a className="brand" href="/">
					<LogoMark />
					{site.name}
				</a>
				<nav aria-label="Main" className="nav">
					{sections ? (
						<>
							<a className="section-link" href="#how">
								How it works
							</a>
							<a className="section-link" href="#start">
								Get started
							</a>
							<a className="section-link" href="#apis">
								Desktop APIs
							</a>
							<a className="section-link" href="#benchmark">
								Benchmark
							</a>
						</>
					) : null}
					<Link params={{ _splat: '' }} to="/docs/$">
						Docs
					</Link>
					<a aria-label="GitHub" className="icon" href={repositoryUrl}>
						<GitHubMark />
					</a>
					{sections ? <ThemeSwitch /> : null}
				</nav>
			</div>
		</header>
	);
}

const releases = `${repositoryUrl}/releases`;

export function SiteFooter() {
	return (
		<footer>
			<div className="wrap foot">
				<div className="foot-brand">
					<a className="brand" href="/">
						<LogoMark />
						{site.name}
					</a>
					<p>
						<a href={site.nitroUi}>NitroUI</a> is made by Margelo. NitroUI Desktop is maintained independently, and is
						MIT licensed.
					</p>
					<p className="foot-version">
						<a href={releases}>v{project.version}</a>
					</p>
				</div>
				<nav aria-label="Footer" className="foot-nav">
					<div>
						<h2>Docs</h2>
						<Link params={{ _splat: 'getting-started' }} to="/docs/$">
							Getting started
						</Link>
						<Link params={{ _splat: 'desktop-apis' }} to="/docs/$">
							Desktop APIs
						</Link>
						<Link params={{ _splat: 'controls' }} to="/docs/$">
							Controls
						</Link>
						<Link params={{ _splat: 'parity' }} to="/docs/$">
							Feature parity
						</Link>
					</div>
					<div>
						<h2>Project</h2>
						<a href={repositoryUrl}>GitHub</a>
						<a href={releases}>Releases</a>
						<a href={`${repositoryUrl}/issues`}>Issues</a>
						<a href={site.bench}>Benchmark</a>
					</div>
					<div>
						<h2>Packages</h2>
						<a href={site.npm.macos}>nitro-ui-macos</a>
						<a href={site.npm.windows}>nitro-ui-windows</a>
						<a href={site.npm.desktop}>nitro-ui-desktop</a>
						<a href={`${repositoryUrl}/blob/main/LICENSE`}>MIT License</a>
					</div>
				</nav>
			</div>
		</footer>
	);
}
