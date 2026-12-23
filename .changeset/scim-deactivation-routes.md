---
"@repo/backend": patch
---

Accept SCIM updates, deactivations, and deletions from identity providers, including the text values Entra ID sends for `active`. These requests were refused before they reached Relic, so removing someone in Okta or Entra ID did not end their access.
