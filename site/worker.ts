interface Env {
	ASSETS: Fetcher;
}

/** The weight an `Accept` header gives each media range it lists. `q=0` means "not acceptable". */
function acceptWeights(accept: string): Map<string, number> {
	const weights = new Map<string, number>();
	for (const entry of accept.split(',')) {
		const [range = '', ...parameters] = entry.split(';').map((part) => part.trim().toLowerCase());
		const q = parameters.find((parameter) => parameter.startsWith('q='));
		const weight = q ? Number(q.slice(2)) : 1;
		// A weight that isn't a number is a malformed entry: skip it instead of guessing.
		if (range && !Number.isNaN(weight)) weights.set(range, Math.min(Math.max(weight, 0), 1));
	}
	return weights;
}

/**
 * Whether a client asks for Markdown over HTML. It has to name `text/markdown` itself (a wildcard such as curl's
 * `*`/`*` is not a request for Markdown) and weigh it at least as high as HTML. A tie goes to Markdown: no browser
 * names it, so a client that does is asking for it.
 */
function prefersMarkdown(accept: string | null): boolean {
	if (!accept) return false;
	const weights = acceptWeights(accept);
	const markdown = weights.get('text/markdown') ?? 0;
	const html = weights.get('text/html') ?? weights.get('text/*') ?? weights.get('*/*') ?? 0;
	return markdown > 0 && markdown >= html;
}

/**
 * The 404 page with a 404 status, for every path that is no file. The page comes from the assets, so it carries the
 * `_headers` rules for every path. `no-store`, because the path may be a file after the next deploy: a cached 404 for
 * a script would keep a tab broken.
 */
async function notFound(request: Request, env: Env): Promise<Response> {
	const page = await env.ASSETS.fetch(
		new Request(new URL('/404', request.url), { method: request.method === 'HEAD' ? 'HEAD' : 'GET' }),
	);
	const headers = new Headers(page.headers);
	headers.set('Content-Type', 'text/html; charset=utf-8');
	headers.set('Cache-Control', 'no-store');
	headers.delete('ETag');
	return new Response(page.body, { status: 404, headers });
}

/**
 * Static assets ignore `Range` and always send the whole file. Safari asks for a video in byte ranges and won't play
 * one served without them, so the worker answers those requests itself. It reads the whole file to do so: the assets
 * don't say how long a file is before its last byte arrives, and `Content-Range` needs that length.
 */
async function serveRange(request: Request, env: Env): Promise<Response> {
	const response = await env.ASSETS.fetch(request);
	if (response.status === 404) return notFound(request, env);
	const headers = new Headers(response.headers);
	headers.set('Accept-Ranges', 'bytes');
	const range = /^bytes=(\d*)-(\d*)$/.exec(request.headers.get('range') ?? '');
	if (request.method !== 'GET' || response.status !== 200 || !range || (!range[1] && !range[2])) {
		return new Response(response.body, { status: response.status, headers });
	}
	const body = await response.arrayBuffer();
	const size = body.byteLength;
	// `bytes=-500` is the last 500 bytes; `bytes=100-` runs to the end.
	const start = range[1] ? Number(range[1]) : Math.max(0, size - Number(range[2]));
	const end = range[1] && range[2] ? Math.min(Number(range[2]), size - 1) : size - 1;
	if (start > end) {
		// Built on the file's headers, which would have a cache keep this error for as long as the file.
		headers.set('Content-Range', `bytes */${size}`);
		headers.set('Cache-Control', 'no-store');
		headers.delete('Content-Type');
		headers.delete('ETag');
		return new Response(null, { status: 416, headers });
	}
	headers.set('Content-Range', `bytes ${start}-${end}/${size}`);
	headers.set('Content-Length', String(end - start + 1));
	// A view of the bytes asked for, not a copy of them.
	return new Response(new Uint8Array(body, start, end - start + 1), { status: 206, headers });
}

/**
 * Runs for the docs, the videos and every path that is no file (`run_worker_first` and `not_found_handling` in
 * `wrangler.jsonc`); every other file is served straight from the static assets. It serves `/docs/<page>` as Markdown
 * to a client that asks for it, byte ranges of videos, and the 404 page for anything that doesn't exist.
 *
 * Every response here is built on one from the assets, so the `_headers` rules for every path (the security headers)
 * are on it; a response made from nothing would need them added by hand.
 */
export default {
	async fetch(request: Request, env: Env): Promise<Response> {
		const url = new URL(request.url);
		// The 404 page's own URL is a file, which would be served with a 200.
		if (url.pathname === '/404') return notFound(request, env);
		if (url.pathname.endsWith('.mp4')) return serveRange(request, env);

		const isMarkdownFile = url.pathname.endsWith('.md');
		if (!isMarkdownFile && prefersMarkdown(request.headers.get('accept'))) {
			const pathname = url.pathname.replace(/\/+$/, '') || '/docs';
			// With the request's headers, so `If-None-Match` reaches the assets and a revisit gets a 304.
			const markdown = await env.ASSETS.fetch(
				new Request(new URL(pathname === '/docs' ? '/docs/index.md' : `${pathname}.md`, url), {
					method: request.method,
					headers: request.headers,
				}),
			);
			if (markdown.ok || markdown.status === 304) {
				const headers = new Headers(markdown.headers);
				if (markdown.ok) headers.set('Content-Type', 'text/markdown; charset=utf-8');
				headers.set('Vary', 'Accept');
				return new Response(markdown.body, { status: markdown.status, headers });
			}
		}

		const response = await env.ASSETS.fetch(request);
		if (response.status === 404) return notFound(request, env);
		const headers = new Headers(response.headers);
		// The same docs URL serves HTML or Markdown depending on `Accept`, so a shared cache has to key on it.
		headers.set('Vary', 'Accept');
		if (isMarkdownFile && response.ok) headers.set('Content-Type', 'text/markdown; charset=utf-8');
		return new Response(response.body, { status: response.status, headers });
	},
} satisfies ExportedHandler<Env>;
