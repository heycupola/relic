# Staging

Staging is a test copy of the website and backend. It runs what is on `canary`, has its own accounts and data, and takes test payments through Autumn's sandbox. Production runs `main`.

The Mac app, the browser and editor extensions, the docs, and releases of the CLI have no staging copy. Open Graph images come from the production worker.

## Test a release

1. Merge the work into `canary`. [Deploy Staging](../.github/workflows/deploy-staging.yml) puts it on <https://staging.withrelic.com>.
2. Sign in, and try what changed. If billing changed, buy a plan with Stripe's test card `4242 4242 4242 4242`, any future date, and any CVC.
3. Run the CLI from source against the same backend. It keeps its login and keys apart from the installed CLI:

   ```sh
   scripts/staging.sh relic login
   ```

   `relic run` and `relic shell` also need the runner: `cd apps/cli && bun run build:runner`.

4. Merge `canary` into `main`.

Never put a real secret in staging. Settings that exist only in production, such as its environment variables, are not covered: compare the names with `bunx convex env list --names-only` for both deployments.

To deploy the current checkout by hand, for example while GitHub Actions is down:

```sh
CONVEX_STAGING_DEPLOY_KEY=... scripts/staging.sh deploy
```

It also needs a Cloudflare login (`bunx wrangler login`). The script stops before it changes anything if the key belongs to another deployment. Staging can't sell with a live Autumn key: the deploy fails.

## Setup

Do this once. In `packages/backend`:

```sh
bunx convex deployment create staging --type prod
bunx convex deployment token create github-staging --deployment staging
```

1. Put the URL of the deployment in `scripts/staging.env`.
2. Set its environment variables in the Convex dashboard. Don't copy secrets from production:

   | Name                                       | Value                                                                                                          |
   | ------------------------------------------ | -------------------------------------------------------------------------------------------------------------- |
   | `SITE_URL`                                 | `https://staging.withrelic.com`                                                                                |
   | `ENVIRONMENT`                              | `staging`                                                                                                      |
   | `BETTER_AUTH_SECRET`                       | A new one from `openssl rand -base64 32`                                                                       |
   | `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET` | A new GitHub OAuth app with the callback `https://staging.withrelic.com/api/auth/callback/github`              |
   | `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | Optional. A new Google OAuth client with the callback `https://staging.withrelic.com/api/auth/callback/google` |
   | `AUTUMN_SECRET_KEY`                        | The sandbox key                                                                                                |
   | `AUTUMN_WEBHOOK_SECRET`                    | From a sandbox webhook to `https://<deployment>.convex.site/webhook/autumn`                                    |

   Leave out `RESEND_API_KEY`. Emails are then skipped.

3. In the repository settings, add the secret `CONVEX_STAGING_DEPLOY_KEY` and the variable `STAGING_ENABLED` with the value `true`.
4. Run the workflow. It creates the Cloudflare worker and the `staging.withrelic.com` address, for which the Cloudflare token needs access to the zone's Workers routes and DNS.
