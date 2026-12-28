# nitrodesktop.com

The NitroUI Desktop website: the landing page and the docs. It is a standalone package (not part of the root Bun workspace) with its own `bun.lock`.

The docs are the guides that ship on npm, in `packages/nitro-ui-macos/docs/` and `packages/nitro-ui-macos/PARITY.md`. The site compiles them in place; nothing is copied. A guide's `# Title` becomes the page title, the paragraph after it the description, and relative `.md` links become site links. The sidebar order lives in `src/lib/guides.ts`, with a shorter sidebar name for a page whose title is long (`navTitles`).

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

- Fumadocs on TanStack Start, prerendered to static files. Search runs in the browser from `/api/search.json`, with the site's own index and ranking in `src/lib/search.ts`: a match in a page's title comes first, a misspelt word still finds its page, and a page's hits stay in document order.
- `vite/project-data.ts` reads the release version and Windows peer dependency from `packages/nitro-ui-desktop/package.json`, the supported NitroUI version from `packages/desktop-tooling/src/versions.ts` and the default macOS minimum from `packages/nitro-ui-macos/src/config.ts`, and downloads each platform's latest run from the bench repository at build time: the bench README shows one chart per platform, and each chart's folder has the run's `summary.json` and `meta.json`. The landing page's numbers, its benchmark chart with its macOS/Windows switch and the short comparison under it are drawn from those files, as is the chart on the docs' benchmark page. A platform whose run can't be read is left out; if none can, those leave out the numbers and link to the repository only. `BENCH_REF=<branch> bun run build` reads another branch of the bench repository, such as one under review.
- The landing page is `src/routes/index.tsx` and `src/components/landing/`: the hero, the workbench (Skylog's screen as code beside the drawn app, which comes apart into its native layers as the reader scrolls), the real captures, the three steps, the Desktop API scenes, the benchmark and the status. `src/styles/tokens.css` has the type, space, radius and motion scales both the landing page and the docs use.
- OG images, the favicon and the touch icon are rendered at build time with Takumi.
- `/docs/<page>.md` serves a page as Markdown, and `/llms.txt` and `/llms-full.txt` list the docs for language models.
- Files are served straight from the static assets. `worker.ts` runs only for the docs, the videos and paths that are no file (`run_worker_first` and `not_found_handling` in `wrangler.jsonc`):
  - A docs page is served as Markdown to a client that names `text/markdown` in `Accept` and weighs it at least as high as HTML (`q` values count, and `q=0` means no).
  - A video is served in the byte ranges Safari asks for, which the static assets don't do.
  - Anything that doesn't exist gets the prerendered 404 page with a 404 status and `Cache-Control: no-store`, so a missing `/assets/` file is never cached like a real one. `/404` itself answers 404 too.
- `public/_headers` sets the security headers (HSTS, `nosniff`, `Referrer-Policy`, `Permissions-Policy` and a Content Security Policy) on every response, the long cache lifetime of the hashed files in `/assets/`, and the charset of the text files. The worker builds its responses on ones from the assets, so they carry the same headers. The policy allows the site's own files, inline scripts and styles, and the Cloudflare Web Analytics beacon: a page that loads anything from another host needs that host added there.
- A navigation that takes longer than 150 ms shows a bar along the top (`src/components/route-pending.tsx`). A page that fails to load shows `src/components/route-error.tsx` with a retry; a docs path the sidebar doesn't list shows the 404 page instead. When a script from an older build is gone after a deploy, the page reloads once to get the new build.
- `src/lib/og.server.tsx` and `src/lib/og-art.tsx` draw the social image of every page with Takumi: the Mac and iPhone for the home page, the drawn control for each control guide, and a picture of each desktop API.
- `patches/` holds a Bun patch for `@tanstack/start-plugin-core`, whose prerender saves every response as text and so corrupts the PNG and ICO files. `scripts/check-images.ts` fails the build if the images come out broken. Drop the patch once the prerender writes binary responses as bytes.

## Deploy

The site is a Cloudflare Worker with static assets (`wrangler.jsonc`).

```sh
bun run deploy       # build, then wrangler deploy
```

Two workflows deploy it, using the `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` repository secrets:

- A push to `main` that runs `.github/workflows/site.yml` (a change to `site/`, the guides or the files they read) deploys the website. The deploy takes the guides, `PARITY.md`, API types, NitroUI version and macOS minimum from the latest `v*` tag. It sets `NITRO_DESKTOP_MANIFEST` to a copy of that tag’s `nitro-ui-desktop` manifest so the site shows Windows desktop API setup only when the published package supports it. If the site needs a guide that the latest release doesn't have, this deploy fails and the next release deploys it.
- Pushing a `v*` tag deploys the website with that release's guides, after the npm packages publish (`.github/workflows/continuous-delivery.yml`). `wrangler.jsonc` attaches the Worker to `nitrodesktop.com` as a custom domain.

## Real captures

`src/assets/captures/` holds images of the demo app (`apps/macos-demo`) running natively on macOS, rendered by the app itself, and in `windows/` on Windows. They are committed, because the site builds on Linux and can't run the app.

- `screen-<name>-<light|dark>.webp`: the whole window at 2x (2400x1600), transparent outside its rounded corners, and `screen-<name>-<light|dark>@1x.webp` at half that.
- `control-<slug>-<light|dark>.webp`: each control the guides document, at 2x, with 14 points of window background around it.
- `manifest.json`: every screen and control with its two files and the pixel size of the 2x file, plus the `nitro-ui-macos` version, the macOS version and the date of the capture.
- `windows/screen-<name>-<light|dark>.webp` and `windows/manifest.json`: the four screens the app has on Windows, at 1x (1200x800), with the `nitro-ui-windows` and Windows versions.

Refresh them on a Mac when a release changes how the app or a control looks, then review and commit the changed files:

```sh
cd apps/macos-demo
bun run captures     # builds Release, captures the app, then runs site/scripts/captures.ts on the PNGs
```

`scripts/captures.ts <dir>` converts a directory of PNGs the app saved, and fails when a control guide has no capture. The `Captures` workflow (`.github/workflows/captures.yml`, started by hand) runs the same command on the CI Mac and uploads the directory as an artifact; it doesn't commit. See `apps/macos-demo/README.md` for how the app captures itself, and for the Windows captures, which `scripts/captures.ts <dir> --windows` converts without touching the macOS ones.
