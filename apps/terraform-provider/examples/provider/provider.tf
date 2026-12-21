terraform {
  required_providers {
    relic = {
      source = "heycupola/relic"
    }
  }
}

provider "relic" {
  # token defaults to the RELIC_SERVICE_TOKEN environment variable.
  # endpoint defaults to the RELIC_CONVEX_SITE_URL environment variable.
}
