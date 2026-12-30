import { SiteFooter, SiteHeader } from '@/components/landing/site-chrome';

/** Plain links only: the page is served without JavaScript for unknown paths. */
export function NotFound() {
	return (
		<div className="nd-landing">
			<SiteHeader />
			<main className="wrap nd-not-found" id="content" tabIndex={-1}>
				<h1>Page not found</h1>
				<p>The page you asked for doesn't exist or has moved.</p>
				<div className="nd-not-found-links">
					<a href="/docs">Read the docs</a>
					<a href="/">Go to the home page</a>
				</div>
			</main>
			<SiteFooter />
		</div>
	);
}
