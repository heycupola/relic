# Django + Relic starter

A minimal Django app that receives `DATABASE_URL`, `DJANGO_SECRET_KEY`, `DJANGO_DEBUG`, and `DJANGO_ALLOWED_HOSTS` from a [`relic.toml` profile](https://docs.withrelic.com/guides/profiles) through [`relic run`](https://docs.withrelic.com/guides/cli#relic-run). The `/health/` endpoint reports whether the keys are present and never prints their values.

## Prerequisites

- Python 3.11 or newer
- The [Relic CLI](https://docs.withrelic.com/introduction#installation)
- A Relic project with `development` and `production` environments

## Run locally with a profile

1. Create a virtual environment and install dependencies:

   ```bash
   python -m venv .venv
   source .venv/bin/activate
   pip install -r requirements.txt
   ```

2. Sign in and point `relic.toml` at your project. Replace `YOUR_PROJECT_ID` with the project ID from `relic projects --json` (or create a project in `relic`):

   ```bash
   relic login
   ```

3. Copy `.env.example` to `.env`, fill in real values, import them into Relic, and delete the file:

   ```bash
   cp .env.example .env
   # Edit .env with a strong DJANGO_SECRET_KEY and your DATABASE_URL.
   relic import .env -e development
   rm .env
   ```

4. Verify the profile resolves names only, migrate, and start the server:

   ```bash
   relic check -e development --profile app
   relic run -e development --profile app -- python manage.py migrate
   relic run -e development --profile app -- python manage.py runserver
   ```

   Check the endpoint from another terminal:

   ```bash
   relic run -e development --profile app -- curl http://127.0.0.1:8000/health/
   ```

The `app` profile in `relic.toml` is unpinned, so `-e development` selects the environment. If you organize a source secret in a folder, change its mapping to `OUTPUT = "folder/KEY"` in `relic.toml`. Profiles contain names only and never values.

## Deploy with Relic

### Push production secrets to Fly.io

1. Create production secrets in Relic and check that the profile resolves:

   ```bash
   cp .env.example .env.production
   # Set DJANGO_DEBUG=false, DJANGO_ALLOWED_HOSTS=your-app.fly.dev,
   # a strong DJANGO_SECRET_KEY, and the production DATABASE_URL.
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

Add a workflow that checks out the repository, installs Python, and runs production migrations with the `app` profile. `oidc: true` verifies that the job has `id-token: write`; the CLI requests the GitHub OIDC token automatically.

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

      - uses: actions/setup-python@v5
        with:
          python-version: "3.12"
          cache: pip

      - run: pip install -r requirements.txt

      - name: Run production migrations with Relic
        uses: heycupola/relic@main
        with:
          service-token: ${{ secrets.RELIC_SERVICE_TOKEN }}
          oidc: true
          profile: app
          environment: production
          command: python manage.py migrate --noinput

      - name: Deploy to Fly.io
        run: flyctl deploy --remote-only
        env:
          FLY_API_TOKEN: ${{ secrets.FLY_API_TOKEN }}
```

For a container build, pass the profile to `docker build --secret` as described in [Docker BuildKit secrets](https://docs.withrelic.com/guides/docker). See [CI/CD Integration](https://docs.withrelic.com/guides/ci-cd-integration#github-actions) for all action inputs.
