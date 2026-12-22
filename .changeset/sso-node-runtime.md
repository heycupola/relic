---
"@repo/backend": patch
---

Run organization SSO in a Node action so SAML can use Node's crypto, and require an active Pro plan to register an SSO provider or generate a SCIM token. Signing in with an existing provider stays available after a downgrade.
