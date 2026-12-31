# Relic Web

Marketing site and dashboard for Relic. Built with Next.js and deployed to Cloudflare Workers via OpenNext.

## Tech Stack

- **Next.js** -- React framework with App Router and RSC
- **OpenNext** -- Cloudflare Workers adapter
- **React 19** -- UI
- **Tailwind CSS** -- Styling
- **Convex** -- Backend (via `@repo/backend`)
- **Better Auth** -- Authentication (Google, GitHub OAuth, passkeys, SSO, SCIM, organizations)
- **PostHog** -- Analytics
- **Cloudflare Workers** -- Deployment target

## Routes

Pages are organized into `(protected)` and `(public)` route groups. Protected pages require authentication and share a centralized auth guard layout.

**Protected** (require auth):

| Route                             | Description                                       |
| --------------------------------- | ------------------------------------------------- |
| `/dashboard`                      | Projects, API keys, activity                      |
| `/dashboard/projects`             | Browser vault for projects                        |
| `/dashboard/projects/[projectId]` | View, add, and edit secrets in the browser        |
| `/dashboard/activity`             | Audit timelines and SIEM export webhooks          |
| `/dashboard/activity/[projectId]` | Audit timeline for one project                    |
| `/dashboard/organization`         | Organization members, projects, access, SSO, SCIM |
| `/invite/[invitationId]`          | Accept or decline an organization invitation      |
| `/dashboard/settings`             | Account settings, recovery, passkeys, billing     |
| `/dashboard/unlock-device`        | Approve a device that waits to be unlocked        |
| `/onboarding`                     | Post-signup flow                                  |
| `/oauth/authorize`                | CLI device code authorization                     |

**Public** (no auth required):

| Route                   | Description                                                |
| ----------------------- | ---------------------------------------------------------- |
| `/`                     | Landing page                                               |
| `/download`             | Install the CLI, Mac app, and editor and Chrome extensions |
| `/download/mac`         | Redirects to the newest Mac app in the update feed         |
| `/agents`               | Choose a coding client, MCP access and sample prompt       |
| `/skill.md`             | Raw instructions from `skills/relic/SKILL.md`              |
| `/llms`                 | Read and copy the Markdown version of the site             |
| `/index.md`             | Raw site overview, CLI commands, pricing, and FAQ          |
| `/llms.txt`             | Index of public resources for LLMs                         |
| `/login`                | Sign in (Google, GitHub, passkey, SSO)                     |
| `/oauth/authorize`      | CLI authorization (sign-in required for approval)          |
| `/blog`                 | Blog index                                                 |
| `/blog/[slug]`          | Blog post                                                  |
| `/changelog`            | Changelog index                                            |
| `/changelog/[slug]`     | Changelog entry                                            |
| `/subscription/success` | Stripe checkout success                                    |
| `/subscription/cancel`  | Stripe checkout cancel                                     |
| `/privacy-policy`       | Privacy policy                                             |
| `/terms-of-service`     | Terms of service                                           |
| `/dpa`                  | Data processing agreement                                  |
| `/og`                   | Proxies OG image requests to the standalone OG worker      |

## Search and sharing

The root layout defaults to `noindex`. Public pages use `lib/content-seo.ts` for their canonical URL, social cards and indexing policy. `/robots.txt` points to `/sitemap.xml`, which includes the homepage, downloads, agent setup, blog, changelog, legal documents, published posts and supported releases. The Markdown reader and raw `/index.md` refer back to the homepage as canonical.

`/agents` generates local client configuration and prompts without collecting project or credential data. Keep `lib/agent-setup.ts` aligned with the CLI modes. `/skill.md` is generated at build time from the repository skill, not a separate copy.

RSS feeds are available at `/blog/rss.xml` and `/changelog/rss.xml`. Each release has a permanent detail URL. Deprecated releases remain readable and in RSS, but are excluded from the sitemap and marked `noindex`. Old `/changelog#<slug>` links still point to the corresponding row.

## Environment

Copy `apps/web/.env.example` to `.env.local` for local development.

Required locally:

- `NEXT_PUBLIC_CONVEX_URL`
- `NEXT_PUBLIC_CONVEX_SITE_URL`
- `NEXT_PUBLIC_SITE_URL`
- `NEXT_PUBLIC_BETTER_AUTH_URL`

Optional locally:

- `NEXT_PUBLIC_ENTERPRISE_URL`
- `NEXT_PUBLIC_POSTHOG_KEY`
- `NEXT_PUBLIC_POSTHOG_HOST`
- `GITHUB_TOKEN`
- `GITHUB_REPOSITORY`
- `OG_WORKER_DEV_URL` (defaults to `http://127.0.0.1:8787`)

Production notes:

- The web worker does not use R2 for caching anymore.
- `/og` is served by this app, but image rendering is delegated to the standalone `relic-og` worker via the `RELIC_OG` service binding in `wrangler.jsonc`.
- If you want GitHub star counts in production, add `GITHUB_TOKEN` as a Cloudflare secret on the `relic-web` worker.
- Keep `NEXT_PUBLIC_SITE_URL` and `NEXT_PUBLIC_BETTER_AUTH_URL` aligned with your deployed public domain when building outside the provided GitHub workflow.

## Content

Blog posts are MDX files in `content/blog/*.mdx`:

```yaml
---
title: Post title
description: Short summary
date: 2026-03-07
updated: 2026-03-08 # Optional; omit until a substantive edit
author: Can Vardar
category: Product
tags:
  - shipping
published: true
---
```

Changelog entries are in `content/changelog/**/*.mdx`. Generated from GitHub Releases with:

```bash
bun run sync:changelog
```

`sync:changelog` also writes `lib/generated/content-sources.json`. The deployed Worker reads that bundle because request-time rendering cannot open the MDX files.

## Structure

```
├── app/
│   ├── (protected)/    # Auth guard layout, dashboard, onboarding
│   ├── (public)/       # Landing, login, OAuth, blog, changelog, legal, subscription
│   ├── api/            # Auth API, GitHub stars
│   ├── og/             # Proxy route for the standalone OG worker
│   ├── layout.tsx      # Root layout
│   └── providers.tsx   # Convex, PostHog, theme providers
├── components/         # UI components
├── content/            # MDX content (blog, changelog)
├── lib/                # Utilities (content parsing, auth, site config)
└── scripts/            # Changelog sync
```

## Development

```bash
bun install
```

Start the OG worker in one terminal:

```bash
cd apps/og-worker
bun run dev
```

Start the web app in another terminal:

```bash
cd apps/web
bun run dev
```

Useful local URLs:

- `http://localhost:3000/`
- `http://localhost:3000/agents`
- `http://localhost:3000/skill.md`
- `http://localhost:3000/og?type=home`
- `http://localhost:3000/og?type=blog-index`
- `http://localhost:3000/og?type=changelog-index`
- `http://localhost:3000/sitemap.xml`

Run `bun test lib/` from `apps/web` to check client setup, the sitemap, entry metadata, release previews and Markdown endpoints against the local content.

### Homepage artwork

The homepage uses **Hybrid Refined**. To try another animation, change the `artwork` prop on
`<Hero>` in `app/(public)/page.tsx` and preview `/`. Valid values are `hybrid-refined`, `hybrid`,
`living`, `ascii`, `monogram`, `flow`, `orb`, and `original`. There is no runtime switcher or
playground route. The lock stays still when the visitor prefers reduced motion.

The Agents, Changelog, and Blog headers reuse that same Hybrid Refined sweep on the existing
keycap, layers, and book drawings. Changelog entries and blog posts do not show those drawings.

## Deployment

Production deploys are handled by `.github/workflows/deploy-web.yml`.

Required GitHub Actions secrets:

- `CLOUDFLARE_API_TOKEN`
- `CLOUDFLARE_ACCOUNT_ID`
- `CONVEX_URL`
- `CONVEX_SITE_URL`
- `POSTHOG_KEY`

Deploy flow on `main`:

1. Sync changelog content from GitHub Releases.
2. Type check the OG worker and the web app.
3. Build the web app with OpenNext.
4. Deploy `relic-og`.
5. Deploy `relic-web`.

For manual local deploys:

```bash
cd apps/og-worker && bun run deploy
cd apps/web && bun run deploy
```
