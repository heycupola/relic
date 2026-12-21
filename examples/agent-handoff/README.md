# From a missing key to a passing check

This example uses two fictional URLs and Node.js 20+. `verify.mjs` validates their schemes and hosts without opening a connection. Neither a database nor a paid model API is required.

Try the program without Relic first (macOS or Linux):

```sh
DATABASE_URL=postgres://db.example.invalid/shop REDIS_URL=redis://cache.example.invalid node verify.mjs
```

## Hand the check to an agent

1. Copy `verify.mjs` to an empty directory. Use a Relic CLI that lists `--mode` under `relic mcp --help`.
2. Run `relic login`, then `relic`. In a disposable project's `development` environment, add only `DATABASE_URL` with the example URL above. Run `relic init` in the new directory to link it.
3. [Configure your client](https://withrelic.com/agents) to start `relic mcp --mode check` there. Ask:

   > Use Relic’s check-keys for DATABASE_URL and REDIS_URL. Report only missing names. Don’t open .env or run a command.

   You should see `REDIS_URL` missing. Relic checks presence, not whether a URL is valid.

4. Add `REDIS_URL` yourself using `relic`. In the same client registration, change `check` to `review` and restart the server. Read the script before approving anything.

   > Check those two keys again. If both exist, use Relic’s run-with-secrets to request `node verify.mjs` with only those names. Report the exit status. Stop if declined or unavailable.

Review the directory, both names and the two arguments in the local prompt. A successful run returns `{"exitCode":0}` without logs. To try a failure, set the **demo** cache URL to `https://cache.example.invalid` and repeat. Both names still exist, but the program exits `1`.

Review requires a macOS system dialog or a controlling Unix terminal. If the prompt isn’t available, stay in check mode. A trusted command can still read its environment; these tools do not sandbox the agent’s other capabilities.

For a [Wrapper](https://wrapper.sh) session on a paired device, use the check step. Share the agent’s terminal, not a shell with injected credentials.
