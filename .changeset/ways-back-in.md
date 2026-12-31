---
"@repo/cli": minor
"@repo/tui": minor
"@repo/backend": minor
"@repo/auth": minor
"@repo/crypto": minor
---

Losing your master password no longer has to mean losing your secrets. Create a recovery code with `relic recovery create`, in the terminal app or on the website, and keep it outside Relic. It opens your secrets and sets a new master password. `relic password reset` does the same on a device that still has your key. On a new device, `relic unlock --device` shows a code, and you approve it on a device or in a browser that is already unlocked. On the website, a passkey that supports it can unlock your secrets, and a new account can start with a passkey and a recovery code instead of a master password. Relic's server still can't open anything, so if you lose every way in, nobody can recover your secrets. Existing accounts have no recovery code until you create one.
