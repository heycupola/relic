terraform {
  required_providers {
    relic = {
      source = "heycupola/relic"
    }
  }
}

data "relic_secrets" "production" {
  environment = "production"
  scope       = "server"
}

output "database_url" {
  value     = data.relic_secrets.production.secrets["DATABASE_URL"]
  sensitive = true
}
