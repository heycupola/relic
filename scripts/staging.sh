#!/usr/bin/env bash
# The test copy of Relic. See docs/staging.md.
#
#   scripts/staging.sh deploy           deploy this checkout's backend and website to staging
#   scripts/staging.sh relic <args>     run the CLI from source against staging
set -euo pipefail

PRODUCTION_CONVEX_URL="https://strong-viper-562.convex.cloud"
root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

fail() {
  echo "staging: $1" >&2
  exit 1
}

# shellcheck source=staging.env
source "$root/scripts/staging.env"
[ -n "$STAGING_CONVEX_URL" ] || fail "set STAGING_CONVEX_URL in scripts/staging.env first"
[ "$STAGING_CONVEX_URL" != "$PRODUCTION_CONVEX_URL" ] || fail "STAGING_CONVEX_URL is production"
STAGING_CONVEX_SITE_URL="${STAGING_CONVEX_URL%.cloud}.site"

deploy() {
  # Without a deploy key, `convex deploy` falls back to the project's production deployment.
  [ -n "${CONVEX_STAGING_DEPLOY_KEY:-}" ] || fail "set CONVEX_STAGING_DEPLOY_KEY"
  export CONVEX_DEPLOY_KEY="$CONVEX_STAGING_DEPLOY_KEY"
  # Empty values win over a local .env.local that points at another backend.
  export CONVEX_DEPLOYMENT="" CONVEX_SELF_HOSTED_URL="" CONVEX_SELF_HOSTED_ADMIN_KEY=""

  cd "$root/packages/backend"
  # Convex runs --cmd before it pushes, with the URL the key belongs to. A key for any other
  # deployment stops here, before anything changes.
  STAGING_CONVEX_URL="$STAGING_CONVEX_URL" bunx convex deploy \
    --cmd-url-env-var-name DEPLOY_TARGET_URL \
    --cmd 'test "$DEPLOY_TARGET_URL" = "$STAGING_CONVEX_URL" || { echo "staging: this deploy key is not for staging" >&2; exit 1; }'
  # Fails when AUTUMN_SECRET_KEY of the deployment is not a sandbox key.
  bunx convex run billing:_setUpPlans

  cd "$root/apps/web"
  # No PostHog key, so tests stay out of the analytics.
  NEXT_PUBLIC_CONVEX_URL="$STAGING_CONVEX_URL" \
    NEXT_PUBLIC_CONVEX_SITE_URL="$STAGING_CONVEX_SITE_URL" \
    NEXT_PUBLIC_SITE_URL="$STAGING_SITE_URL" \
    NEXT_PUBLIC_BETTER_AUTH_URL="$STAGING_SITE_URL" \
    NEXT_PUBLIC_POSTHOG_KEY="" \
    bunx opennextjs-cloudflare build
  bunx wrangler deploy --env staging
}

case "${1:-}" in
  deploy)
    deploy
    ;;
  relic)
    shift
    # DEV keeps the login and keys apart from the installed CLI: ~/.config/relic-dev and its own
    # keychain entry.
    DEV=true \
      RELIC_CONVEX_URL="$STAGING_CONVEX_URL" \
      RELIC_CONVEX_SITE_URL="$STAGING_CONVEX_SITE_URL" \
      RELIC_SITE_URL="$STAGING_SITE_URL" \
      exec bun run "$root/apps/cli/index.ts" "$@"
    ;;
  *)
    fail "use 'deploy' or 'relic <args>'"
    ;;
esac
