# Working on the Raycast extension

```sh
bun install
cd apps/raycast-extension
bun run dev
```

`bun run dev` needs macOS with Raycast installed. `bun run build`, `bun run lint`, and `bun test` run anywhere.

## Publishing to the Raycast Store

The store builds from a pull request to [raycast/extensions](https://github.com/raycast/extensions). Raycast reviews it by hand.

The extension belongs to the Raycast user `icanvardar`, set as `author` in `package.json`.

The screenshots in `metadata/` are 2000 × 1250 PNG files on one shared background. Use made-up data for new ones, because names are visible.

For every release:

1. Add an entry to `CHANGELOG.md` with `{PR_MERGE_DATE}` as its date.
2. Export the store copy to a new folder. It leaves out the tests and other files that only serve this repository, and uses Raycast's scripts and formatting.

   ```sh
   bun apps/raycast-extension/scripts/export-store.ts /tmp/relic-raycast
   cd /tmp/relic-raycast
   npm install
   npm run lint
   npm run build
   ```

3. Test the build in Raycast with `npm run dev`.
4. Run `git init && git add -A && git commit -m "Relic"`, then `npm run publish`. It asks for GitHub access to your repositories and opens the pull request. To avoid giving that access, copy the folder to `extensions/relic-secrets` in your fork and open the pull request yourself.
