---
"@repo/cli": patch
---

A usage error no longer repeats an argument, an unknown command, or the value that an option was given. `relic secrets set KEY value` printed the value back as an unexpected argument, and an unknown command or a wrong option value was quoted too. The message now counts the unexpected arguments and names the command and the options that it has. An option that the command doesn't have is named only when it is made of lowercase letters and dashes, and never under `relic password`. `relic secrets get`, `delete` and `scope` don't repeat a key that has the form `KEY=value`, and a vault command says "Not a vault item ID" before any request when the ID has another form.

`relic secrets get` and `relic history --reveal` unlock the project key before they ask for the values of a protected environment, so a missing or wrong master password no longer uses a grant or writes to the activity log. `relic profile suggest`, `relic check --scan` and `relic dev --scan` stop with a message in a folder that is far larger than a project, instead of reading a whole disk. The spinner no longer writes without end in a terminal that reports a width of 0.
