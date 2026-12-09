interface Env {
	ASSETS: Fetcher;
}

/** Serves `/docs/<page>.md` when a client asks for Markdown, and every other request from the static assets. */
export default {
	async fetch(request: Request, env: Env): Promise<Response> {
		const url = new URL(request.url);
		const wantsMarkdown = request.headers.get('accept')?.includes('text/markdown') ?? false;
		if (wantsMarkdown && !url.pathname.endsWith('.md')) {
			const pathname = url.pathname.replace(/\/+$/, '') || '/docs';
			const markdown = await env.ASSETS.fetch(new URL(pathname === '/docs' ? '/docs/index.md' : `${pathname}.md`, url));
			if (markdown.ok) {
				const headers = new Headers(markdown.headers);
				headers.set('Content-Type', 'text/markdown; charset=utf-8');
				headers.set('Vary', 'Accept');
				return new Response(markdown.body, { status: 200, headers });
			}
		}
		const response = await env.ASSETS.fetch(request);
		const headers = new Headers(response.headers);
		// The same docs URL serves HTML or Markdown depending on `Accept`, so a shared cache has to key on it.
		headers.set('Vary', 'Accept');
		if (url.pathname.endsWith('.md')) headers.set('Content-Type', 'text/markdown; charset=utf-8');
		return new Response(response.body, { status: response.status, headers });
	},
} satisfies ExportedHandler<Env>;
