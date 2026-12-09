interface Env {
	ASSETS: Fetcher;
}

/**
 * Static assets ignore `Range` and always send the whole file. Safari asks for a video in byte ranges and won't play
 * one served without them, so the worker answers those requests itself.
 */
async function serveRange(request: Request, env: Env): Promise<Response> {
	const response = await env.ASSETS.fetch(request);
	const headers = new Headers(response.headers);
	headers.set('Accept-Ranges', 'bytes');
	const range = /^bytes=(\d*)-(\d*)$/.exec(request.headers.get('range') ?? '');
	if (response.status !== 200 || !range || (!range[1] && !range[2])) {
		return new Response(response.body, { status: response.status, headers });
	}
	const body = await response.arrayBuffer();
	const size = body.byteLength;
	// `bytes=-500` is the last 500 bytes; `bytes=100-` runs to the end.
	const start = range[1] ? Number(range[1]) : Math.max(0, size - Number(range[2]));
	const end = range[1] && range[2] ? Math.min(Number(range[2]), size - 1) : size - 1;
	if (start > end) {
		return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${size}` } });
	}
	headers.set('Content-Range', `bytes ${start}-${end}/${size}`);
	headers.set('Content-Length', String(end - start + 1));
	return new Response(body.slice(start, end + 1), { status: 206, headers });
}

/**
 * Serves `/docs/<page>.md` when a client asks for Markdown, byte ranges of videos, and every other request from the
 * static assets.
 */
export default {
	async fetch(request: Request, env: Env): Promise<Response> {
		const url = new URL(request.url);
		if (url.pathname.endsWith('.mp4')) return serveRange(request, env);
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
