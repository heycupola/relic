# Rails + Relic starter

A minimal Rails API app that receives `RAILS_ENV`, `DATABASE_URL`, `SECRET_KEY_BASE`, and `APP_API_TOKEN` from a [`relic.toml` profile](https://docs.withrelic.com/guides/profiles) through [`relic run`](https://docs.withrelic.com/guides/cli#relic-run). The `/health` endpoint reports whether the keys are present and never prints their values.

## Prerequisites

- Ruby 3.2 or newer and Bundler
- PostgreSQL
- The [Relic CLI](https://docs.withrelic.com/introduction#installation)
- A Relic project with `development` and `production` environments

## Run locally with a profile

1. Install gems:

   ```bash
   bundle install
   ```

2. Sign in and point `relic.toml` at your project. Replace `YOUR_PROJECT_ID` with the project ID from `relic projects --json` (or create a project in `relic`):

   ```bash
   relic login
   ```

3. Copy `.env.example` to `.env`, fill in real values, import them into Relic, and delete the file:

   ```bash
   cp .env.example .env
   # Edit .env with your local database URL, secret key base, and API token.
   relic import .env -e development
   rm .env
   ```

4. Verify the profile resolves names only, prepare the database, and start the server:

   ```bash
   relic check -e development --profile app
   relic run -e development --profile app -- bin/rails db:prepare
   relic run -e development --profile app -- bin/rails server
   ```

   Check the endpoint from another terminal:

   ```bash
   relic run -e development --profile app -- bash -c \
     'curl -H "X-Api-Token: $APP_API_TOKEN" http://localhost:3000/health'
   ```

The `app` profile in `relic.toml` is unpinned, so `-e development` selects the environment. If you organize a source secret in a folder, change its mapping to `OUTPUT = "folder/KEY"` in `relic.toml`. Profiles contain names only and never values.

## Deploy with Relic

### Push production secrets to Fly.io

1. Create production secrets in Relic and check that the profile resolves:

   ```bash
   cp .env.example .env.production
   # Set RAILS_ENV=production, the production DATABASE_URL, SECRET_KEY_BASE, and APP_API_TOKEN.
   relic import .env.production -e production
   rm .env.production
   relic check -e production --profile app
   ```

2. From the app directory, create the Fly.io app and Dockerfile once, then push the profile's secrets and deploy:

   ```bash
   fly launch
   relic push -e production --profile app --target fly --dry-run
   relic push -e production --profile app --target fly --yes
   fly deploy
   ```

   Relic uses the profile's output names as Fly secret names. Authenticate with `fly auth login` or set `FLY_API_TOKEN`.

### Deploy from GitHub Actions with an OIDC service account

Create a service account that trusts your repository, then store the printed token as the `RELIC_SERVICE_TOKEN` repository secret:

```bash
relic service-account create --name "github-deploy" --github your-org/your-repo --branch main
```

Add a workflow that checks out the repository, installs Ruby, and runs the production database preparation with the `app` profile. `oidc: true` verifies that the job has `id-token: write`; the CLI requests the GitHub OIDC token automatically.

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

      - uses: ruby/setup-ruby@v1
        with:
          bundler-cache: true

      - name: Prepare production database with Relic
        uses: heycupola/relic@main
        with:
          service-token: ${{ secrets.RELIC_SERVICE_TOKEN }}
          oidc: true
          profile: app
          environment: production
          command: bundle exec rails db:prepare

      - name: Deploy to Fly.io
        run: flyctl deploy --remote-only
        env:
          FLY_API_TOKEN: ${{ secrets.FLY_API_TOKEN }}
```

For a container build, pass the profile to `docker build --secret` as described in [Docker BuildKit secrets](https://docs.withrelic.com/guides/docker). See [CI/CD Integration](https://docs.withrelic.com/guides/ci-cd-integration#github-actions) for all action inputs.
