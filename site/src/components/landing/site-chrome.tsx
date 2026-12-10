import { Link } from '@tanstack/react-router';
import { ThemeSwitch } from 'fumadocs-ui/layouts/shared/slots/theme-switch';

import { LogoMark } from '@/components/logo';
import { repositoryUrl } from '@/lib/guides';
import { site } from '@/lib/site';

export function SiteHeader() {
	return (
		<header className="wrap top">
			<a className="skip" href="#content">
				Skip to content
			</a>
			<a className="brand" href="/">
				<LogoMark />
				{site.name}
			</a>
			<nav aria-label="Main" className="nav">
				{/* Most visitors go to the docs next. A docs page renders only once its code has loaded, so fetch it as soon
				as the page shows rather than when the link is hovered. */}
				<Link params={{ _splat: '' }} preload="render" to="/docs/$">
					Docs
				</Link>
				<a href={repositoryUrl}>GitHub</a>
				<ThemeSwitch />
			</nav>
		</header>
	);
}

export function SiteFooter() {
	return (
		<footer className="wrap">
			<div className="row">
				<p>
					<a href={site.nitroUi}>NitroUI</a> is made by Margelo. NitroUI Desktop is maintained independently.
				</p>
				<nav aria-label="Footer">
					<Link params={{ _splat: '' }} to="/docs/$">
						Docs
					</Link>
					<a href={repositoryUrl}>GitHub</a>
					<a href={site.npm.macos}>nitro-ui-macos on npm</a>
					<a href={site.npm.desktop}>nitro-ui-desktop on npm</a>
					<a href={`${repositoryUrl}/blob/main/LICENSE`}>MIT License</a>
				</nav>
			</div>
		</footer>
	);
}
