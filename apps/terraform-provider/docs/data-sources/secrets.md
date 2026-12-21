---
page_title: "relic_secrets Data Source - relic"
subcategory: ""
description: |-
  Reads and decrypts the secrets in a Relic environment.
---

# relic_secrets (Data Source)

Reads the secrets in a Relic environment and decrypts them locally. Secret values are returned in the sensitive `secrets` map.

## Example Usage

```terraform
data "relic_secrets" "production" {
  environment = "production"
  scope       = "server"
}

output "database_url" {
  value     = data.relic_secrets.production.secrets["DATABASE_URL"]
  sensitive = true
}
```

## Schema

### Required

- `environment` (String) Environment name or slug.

### Optional

- `folder` (String) Folder name or slug inside the environment. Omit to read secrets at the environment root.
- `scope` (String) Only include secrets with this scope: `client`, `server`, or `shared`.

### Read-Only

- `secrets` (Map of String, Sensitive) Map of secret names to decrypted values.
- `environment_id` (String) ID of the environment the secrets were read from.
- `folder_id` (String) ID of the folder the secrets were read from. Null when reading the environment root.
