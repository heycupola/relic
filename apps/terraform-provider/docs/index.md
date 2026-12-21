---
page_title: "Relic Provider"
subcategory: ""
description: |-
  Reads secrets stored in Relic.
---

# Relic Provider

The Relic provider reads secrets from a [Relic](https://withrelic.com) environment. It authenticates with a Relic service account token, fetches encrypted secret values, and decrypts them locally with the same algorithms as the Relic CLI.

Secret values are marked sensitive in Terraform, but Terraform still stores them in state. Use an encrypted remote backend and restrict access to state.

## Example Usage

```terraform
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
```

## Schema

### Optional

- `token` (String, Sensitive) Relic service account token. Defaults to the `RELIC_SERVICE_TOKEN` environment variable.
- `endpoint` (String) Relic API endpoint (the Convex site URL). Defaults to the `RELIC_CONVEX_SITE_URL` environment variable, then `https://strong-viper-562.convex.site`.
- `oidc_token` (String, Sensitive) OIDC identity token for a service account with an OIDC policy. Defaults to the `RELIC_OIDC_TOKEN` environment variable.
