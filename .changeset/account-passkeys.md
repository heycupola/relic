---
"@repo/backend": minor
---

Existing Relic accounts can now register, rename and remove passkeys in Dashboard → Settings. Use a passkey to sign in on the web or during CLI device authorization. Google and GitHub remain available. This doesn't change the vault master password or replace device approval.

Deploy the Better Auth component schema and backend before the web client. Set `SITE_URL` to the browser's public HTTPS origin. Passkeys are bound to its hostname.
