# Next.js + Relic starter

A minimal Next.js app that receives `DATABASE_URL`, `NEXT_PUBLIC_API_URL`, and `SESSION_SECRET` from a [`relic.toml` profile](https://docs.withrelic.com/guides/profiles) through [`relic run`](https://docs.withrelic.com/guides/cli#relic-run). The page shows which keys are present and never prints their values.

## Prerequisites

- Node.js 20 or newer
- The [Relic CLI](https://docs.withrelic.com/introduction#installation)
- A Relic project with `development` and `production` environments

## Run locally with a profile

1. Install dependencies:

   ```bash
   npm install
   ```

2. Sign in and point `relic.toml` at your project. Replace `YOUR_PROJECT_ID` with the project ID from `relic projects --json` (or create a project in `relic`):

   ```bash
   relic login
   ```

3. Copy `.env.example` to `.env.local`, fill in real values, import them into Relic, and delete the file:

   ```bash
   cp .env.example .env.local
   # Edit .env.local with your development values.
   relic import .env.local -e development
   rm .env.local
   ```

4. Verify the profile resolves names only, then start the app:

   ```bash
   relic check -e development --profile app
   relic run -e development --profile app -- npm run dev
   ```

   Open http://localhost:3000. `relic run` decrypts the profile's keys locally and injects them into `next dev` without creating a `.env` file.

The `app` profile in `relic.toml` is unpinned, so `-e development` selects the environment. To read a key from a folder, change a mapping to `OUTPUT = "folder/KEY"`. Profiles contain names only and never values.

> `relic run` gives the command only the selected secrets and a small allowlist of system variables. Next.js sets `NODE_ENV` for its own scripts. If your build needs other shell variables, add them to the profile or use `relic run --inherit-env`.

## Deploy with Relic

### Push production secrets to Vercel

1. Create production secrets in Relic and check that the profile resolves:

   ```bash
   cp .env.example .env.production
   # Fill in production values.
   relic import .env.production -e production
   rm .env.production
   relic check -e production --profile app
   ```

2. Review the names Relic will write, then push the profile to Vercel:

   ```bash
   relic push -e production --profile app --target vercel --dry-run
   relic push -e production --profile app --target vercel --yes
   ```

   Relic uses the profile's output names as Vercel variable names. Authenticate with `vercel login` or set `VERCEL_TOKEN`. Link the project with `vercel link` first so Relic can find the Vercel project.

3. Deploy the app with Vercel:

   ```bash
   npx vercel deploy --prod
   ```

### Deploy from GitHub Actions with an OIDC service account

Create a service account that trusts your repository, then store the printed token as the `RELIC_SERVICE_TOKEN` repository secret:

```bash
relic service-account create --name "github-deploy" --github your-org/your-repo --branch main
```

Add a workflow that checks out the repository, installs Node.js, and lets the Relic action run the production build with the `app` profile. `oidc: true` verifies that the job has `id-token: write` before deploying; the CLI requests the GitHub OIDC token automatically.

```yaml
name: Deploy

on:
  push:
    branches: [main]

permissions:
  contents: read
  id-token: write

jobs:
  deploy:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4

      - uses: actions/setup-node@v4
        with:
          node-version: 22
          cache: npm

      - run: npm ci

      - name: Build with Relic
        uses: heycupola/relic@main
        with:
          service-token: ${{ secrets.RELIC_SERVICE_TOKEN }}
          oidc: true
          profile: app
          environment: production
          command: npm run build

      - name: Deploy to Vercel
        run: npx vercel deploy --prod --token=${{ secrets.VERCEL_TOKEN }}
```

For a container build, pass the profile to `docker build --secret` as described in [Docker BuildKit secrets](https://docs.withrelic.com/guides/docker). See [CI/CD Integration](https://docs.withrelic.com/guides/ci-cd-integration#github-actions) for all action inputs.
