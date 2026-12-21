# Relic OG Worker

Standalone Cloudflare Worker that renders Relic's 1200 × 630 Open Graph images.

## What it does

- Renders branded OG images for:
  - `home`
  - `agents`
  - `blog-index`
  - `changelog-index`
  - `blog-entry`
  - `changelog-entry`
  - `privacy-policy`, `terms-of-service`, `dpa`
- Caches rendered responses at the edge
- Stays decoupled from Next.js and OpenNext runtime internals
- Uses bundled Geist fonts so cards match the site typography

The public `/og` URL is still served by the web app, but `apps/web/app/og/route.tsx` now proxies those requests to this worker through a Cloudflare service binding.

Entry cards take a required `title` and optional `description` and `footer` query parameters. The worker bundles the static copy from `apps/web/lib/site-copy.ts`, the keycap, book and layers from `apps/web/public`, and the lock in `assets/lock.bin` (PNG). Bump `OG_VERSION` in `site-copy.ts` after editing the design or static text. It controls both the edge cache name and the public image URL.

## Environment

This worker does not require its own `.env` file.

Production expects:

- the worker name to stay `relic-og`
- the web worker to expose a `RELIC_OG` service binding pointing at `relic-og`

Those bindings are already defined in `apps/web/wrangler.jsonc`.

## Development

Run the OG worker:

```bash
bun run dev
```

If you also want to see the card through `http://localhost:3000/og`, run the web app separately:

```bash
cd ../web
bun run dev
```

The web app will proxy local `/og` requests to `http://127.0.0.1:8787` by default. Override that with `OG_WORKER_DEV_URL` if needed.

## Deploy

This worker is deployed before the web worker by `.github/workflows/deploy-web.yml`.

```bash
bun run deploy
```
