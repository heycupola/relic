# Relic starter templates

Minimal applications that read their secrets through a [`relic.toml` profile](https://docs.withrelic.com/guides/profiles) and [`relic run`](https://docs.withrelic.com/guides/cli#relic-run). No `.env` file is written to disk.

| Template                     | Stack           | Deploy guide                                  |
| ---------------------------- | --------------- | --------------------------------------------- |
| [Next.js](nextjs/README.md)  | Next.js + React | Vercel, or GitHub Actions with Relic OIDC     |
| [Rails](rails/README.md)     | Ruby on Rails   | Fly.io, or GitHub Actions with Relic OIDC     |
| [Django](django/README.md)   | Django + Python | Fly.io, or GitHub Actions with Relic OIDC     |

## How the templates use Relic

Each template contains a `relic.toml` with an `app` profile. Replace `YOUR_PROJECT_ID` with the ID of your Relic project, then import development secrets and run the app with the profile:

```bash
relic login
# Create or open a project and its development/production environments in `relic`.
# Copy the project ID into relic.toml, replacing YOUR_PROJECT_ID.

cp .env.example .env.local # or .env for Rails/Django
# Fill in the values for your local setup.
relic import .env.local -e development
rm .env.local

relic check -e development --profile app
relic run -e development --profile app -- <dev command>
```

The profile maps the environment variable names your app reads to secret names in Relic. Change a mapping to `folder/KEY` when the source lives in a folder:

```toml
[profiles.app.keys]
DATABASE_URL = "database/URL"
```

Profiles contain names only, never values. Commit `relic.toml` if you are comfortable sharing those names with repository readers. Keep `.env*` files out of version control.

Each template README has a **Deploy with Relic** section covering production secrets, platform sync with `relic push`, and a GitHub Actions workflow using an OIDC service account and the [`heycupola/relic` action](https://github.com/heycupola/relic/blob/canary/action.yml).

For container builds, see [Docker BuildKit secrets](https://docs.withrelic.com/guides/docker) for passing profile values to `docker build --secret` without writing them into image layers.
