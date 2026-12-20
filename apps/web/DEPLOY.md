# Cloudflare Workers Deployment

## Local Deploy

Required environment variables:

```bash
export CLOUDFLARE_API_TOKEN="your-token"
export CLOUDFLARE_ACCOUNT_ID="your-account-id"
```

From `apps/web`:

1. Dev server (port 3000)
   - `bun run dev`
2. Preview (builds and runs locally in Workers runtime)
   - `bun run preview`
3. Deploy
   - `bun run deploy`

## CI/CD

The [web deployment workflow](../../.github/workflows/deploy-web.yml) runs for changes under `apps/web/`, `apps/og-worker/`, or `packages/ui/`. It can also be triggered manually.

- **Pull request to `main`**: type-check both workers and build the web app without deploying.
- **Push to `main`**: build, deploy the [OG worker](../og-worker/README.md), then deploy the web app.

GitHub secrets used by the workflow:

- Build: `CONVEX_URL`, `CONVEX_SITE_URL`, and `POSTHOG_KEY` for the corresponding `NEXT_PUBLIC_*` settings. Use only public client configuration for these values.
- Deployment: `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`.

## Architecture

- `next.config.js` — Next.js configuration
- `open-next.config.ts` — OpenNext adapter configuration
- `wrangler.jsonc` — Cloudflare Workers config (no secrets stored)
- `.open-next/` — Build output (gitignored)
