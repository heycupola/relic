---
"@repo/backend": patch
---

Update Better Auth to 1.7 to pick up its security fixes. Accounts, sessions, and SCIM tokens carry over. SAML providers added without metadata XML now need the identity provider's entity ID before members can sign in.
