# Publishing to the Raycast Store

The store builds from a pull request to [raycast/extensions](https://github.com/raycast/extensions). Raycast reviews it by hand.

The extension belongs to the Raycast user `icanvardar`, set as `author` in `package.json`.

Before the first release, run `bun run dev` on a Mac and take at least three screenshots with Raycast's **Capture Window**. Save them as 2000 × 1250 PNG files in `metadata/`. Use a test account, because names are visible.

For every release:

1. Add an entry to `CHANGELOG.md` with `{PR_MERGE_DATE}` as its date.
2. Copy this folder out of the monorepo, because the store needs an npm lockfile:

   ```sh
   rsync -a --exclude node_modules --exclude dist --exclude raycast-env.d.ts --exclude turbo.json --exclude PUBLISHING.md apps/raycast-extension/ /tmp/relic-raycast/
   cd /tmp/relic-raycast
   npm install
   npx ray lint
   npm run build
   git init && git add -A && git commit -m "Relic"
   npx ray publish
   ```

`ray publish` opens the pull request from your GitHub account.
