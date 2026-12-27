---
"@repo/cli": patch
"@repo/tui": patch
---

`relic import` and the terminal UI's secrets editor import a `.env` line only when it is a whole assignment: a valid name, `=`, and a value. Every other line is reported by its line number, and its text is never printed: a line that is not `KEY=value`, a name that breaks the naming rules, an empty value, a quote that is never closed, and a value that spans lines without quotes, such as a pasted private key. Put such a value in quotes.

An empty value (`KEY=`, or `""` in JSON and from a provider) is reported as invalid in the plan. Before, it was listed as new, and the write then failed for its whole batch of 100.

In `relic import --json`, the `key` of an `invalid` entry of a `.env` source is always a position such as `line 3`, also for a duplicate name and for a value that is too long. The message for a quote that is never closed no longer names the key.

The terminal UI's editor now reads `.env` text with the reader of `relic import`. Inline comments after unquoted values, `export` and backtick quotes work as they do there. A line without `=` is no longer ignored, and a quote that is never closed no longer takes the lines below it into its value: both are named under the editor with their line and block the save. `ctrl+t` waits while a line can't be read.
