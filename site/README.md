# nitrodesktop.com

The NitroUI Desktop website: the landing page and the docs. It is a standalone package (not part of the root Bun workspace) with its own `bun.lock`.

The docs are the guides that ship on npm, in `packages/nitro-ui-macos/docs/` and `packages/nitro-ui-macos/PARITY.md`. The site compiles them in place; nothing is copied. A guide's `# Title` becomes the page title, the paragraph after it the description, and relative `.md` links become site links. The sidebar order lives in `src/lib/guides.ts`.

## Develop

```sh
bun install          # at the repository root, for the docs' type hovers
cd site
bun install
bun run dev          # http://localhost:5173 unless you pass --port
```

Other commands:

```sh
bun run check:docs   # every guide in the sidebar, every relative link and #anchor resolves
bun run check:snippets # the landing page's desktop API examples compile
bun run build        # check:docs, check:snippets and check:css, prerender the whole site to dist/client, then strip the scripts from the 404 page and check the images
bun run preview      # build, then serve dist/client with the worker through wrangler dev
bun run lint         # oxlint, with fixes
bun run format       # oxfmt
bun run typecheck
```

Code samples that import a package get type hovers (Fumadocs Twoslash), checked against `packages/nitro-ui-desktop` with the root workspace installed. A sample that doesn't compile, such as one that calls a function it doesn't define, is shown without hovers and the build prints its errors as a `[twoslash]` warning. The landing page's desktop API examples are checked the same way by `check:snippets`, which fails the build; it declares the app functions they call, such as `save`, in `scripts/check-snippets.ts`.

`bun run build` fails when a guide is missing from the sidebar, a link or anchor in a guide doesn't resolve, or a prerendered page links to a page that doesn't exist.

## How it fits together

- Fumadocs on TanStack Start, prerendered to static files. Search runs in the browser from `/api/search.json`.
- `vite/project-data.ts` reads the supported NitroUI version from `packages/desktop-tooling/src/versions.ts` and the default macOS minimum from `packages/nitro-ui-macos/src/config.ts`, and downloads the latest benchmark chart from the bench repository at build time. If the download fails, the benchmark section links to the repository only.
- OG images, the favicon and the touch icon are rendered at build time with Takumi.
- `/docs/<page>.md` serves a page as Markdown, and `/llms.txt` and `/llms-full.txt` list the docs for language models.
- `worker.ts` serves the Markdown version of a docs page to clients that send `Accept: text/markdown`, and every other request from the static assets.
- `src/lib/og.server.tsx` and `src/lib/og-art.tsx` draw the social image of every page with Takumi: the Mac and iPhone for the home page, the drawn control for each control guide, and a picture of each desktop API.
- `patches/` holds a Bun patch for `@tanstack/start-plugin-core`, whose prerender saves every response as text and so corrupts the PNG and ICO files. `scripts/check-images.ts` fails the build if the images come out broken. Drop the patch once the prerender writes binary responses as bytes.

## Deploy

The site is a Cloudflare Worker with static assets (`wrangler.jsonc`).

```sh
bun run deploy       # build, then wrangler deploy
```

Two workflows deploy it, using the `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` repository secrets:

- A push to `main` that runs `.github/workflows/site.yml` (a change to `site/`, the guides or the files they read) deploys the website. The guides, `PARITY.md`, the API types, and the NitroUI version and macOS minimum the site reads from `versions.ts` and `config.ts` are taken from the latest `v*` tag, so the docs never describe changes that aren't on npm yet. If the site needs a guide that the latest release doesn't have, this deploy fails and the next release deploys it.
- Pushing a `v*` tag deploys the website with that release's guides, after the npm packages publish (`.github/workflows/continuous-delivery.yml`). `wrangler.jsonc` attaches the Worker to `nitrodesktop.com` as a custom domain.
