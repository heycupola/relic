---
"@repo/cli": minor
"@repo/auth": minor
"@repo/tui": patch
---

The master password is no longer written to a file. On a device without a keychain that Relic can use, it was saved in plain text in `~/.config/relic/password` (`%APPDATA%\relic\password` on Windows). There it now stays only in the memory of the running process: a CLI command asks for it in a terminal when it needs it, and the terminal UI asks at each start. Nothing changes on a device with a keychain.

A script on a device without a keychain that relied on the file now fails with `password_required`. Use a service account with `RELIC_SERVICE_TOKEN` there. On such a device `relic password unlock` fails with `password_not_saved`, because there is nowhere to save the password.

A `password` file that exists is moved into a keychain that works and is empty, and deleted when the keychain already holds the same password. Without a keychain Relic doesn't use it, and deletes it when you type the password that it holds. Setting, changing or unlocking the password and `relic logout` delete it too.
