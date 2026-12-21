# Connect from the personal vault

Use `relic vault list` to find the UUID of a saved item. Run `relic connect <id>` with that UUID. Check the host, port, account and database, if shown. Type `connect` to start one interactive session. Any other answer cancels.

Use your own Relic login on a trusted local macOS or Linux terminal. Keep all three standard streams on a terminal. The command rejects CI, remote SSH sessions, Relic tokens, `RELIC_API_KEY` and `RELIC_PASSWORD`. It checks the item's `expires_at` before and after confirmation. Expiry does not end an active connection.

There are no connection flags, command arguments, project defaults or automatic retries. Relic uses fixed native executable paths, with `/` as the working directory. It rejects symlinks, wrappers and executables or parent directories that are not root-owned or allow group or public writes.

## PostgreSQL

Use a `database` item with `host`, `username`, `database`, `password` and optional `port` (default `5432`). Alternatively, use only `url` for the connection:

```text
postgresql://USER:PASSWORD@HOST:PORT/DATABASE
```

`postgres://` also works. The port is optional. Percent-encode password characters outside `A-Z`, `a-z`, `0-9`, `-._~`. Relic rejects query options, fragments, mixed fields and multiple hosts. It passes separate libpq fields to `psql`, never a connection string.

Both clients accept a dotted ASCII DNS name, `localhost` or canonical IPv4. Account and database names use up to 63 ASCII letters, digits, underscores, dots or hyphens. Start with a letter, digit or underscore.

Use `psql` and libpq 16 or newer. Relic checks `/usr/lib/postgresql/<version>/bin`, `/usr/pgsql-<version>/bin` and `/Library/PostgreSQL/<version>/bin` for versions 19 through 16, then `/usr/bin` and `/usr/local/bin`. The server must support SCRAM-SHA-256 and TLS. `verify-full` checks the host against a certificate trusted by the system, even on localhost. GSS encryption and client certificates are off.

`psql -X -w -n -P pager=off` skips startup scripts, password prompts, readline and the pager. Relic disables history and password files. **`PGPASSWORD` is visible in the client process environment.** Depending on your OS, other processes with sufficient access can read it. Programs you start inside `psql` can inherit it. Avoid shell commands, scripts and reconnecting to another host. Exit with `\q`.

## SSH

Use an `ssh` item with `host`, `username` and one unencrypted OpenSSH `private_key`. SSH uses port 22. A stored passphrase, host alias, URL or embedded port is not supported. Verify the host key separately and add it to your trusted known hosts first.

Relic requires `/usr/bin/ssh`, `/usr/bin/ssh-agent`, `/usr/bin/ssh-add` and `/usr/bin/mkfifo`. A private directory under `/tmp` holds an agent socket and a named pipe. Only the host and account cross the pipe. The pipe stores no data on disk. `ssh -F` reads those settings instead of local SSH configuration. Relic disables disk identities, forwarding, connection sharing, local escapes and password prompts. Unknown or changed host keys fail.

`ssh-add` receives the key on stdin. The new agent holds it for at most 60 seconds. Relic stops the agent and removes the directory on exit, error or a handled interrupt. A forced OS kill can prevent cleanup. The command does not change your existing agent. Use a trusted local account: processes running as you can access the private socket while it exists. Exit the remote shell to disconnect.

## Short-lived database leases

For a command that needs PostgreSQL access without receiving your saved admin password, run:

```bash
relic run --db-lease ITEM_ID --ttl 1h -- npm run migrate
```

Use an unexpired personal `database` item whose account can create login roles and grant its own role to them. PostgreSQL 16 and later require that account to be a superuser for self-membership. Relic uses the same host, port, username, database, password and URL validation as `relic connect`, plus the same trusted native `psql` executables, working directory, verified TLS (`verify-full` with the system trust store), SCRAM authentication and disabled password, history and certificate files.

`--ttl` is required and accepts `s`, `m`, `h` or `d` units from 1 second up to 24 hours. Relic creates a random `relic_lease_...` login role with a random password and `VALID UNTIL` set from the database server's clock. The role is granted membership in the admin role and defaults to `SET ROLE` that admin role, so the command gets the admin account's privileges while `session_user` remains the temporary role. Relic sends the role SQL over `psql` stdin, never in process arguments, and discards `psql` output so errors cannot echo the password.

The command receives the temporary role's connection URL as `DATABASE_URL`, overriding a project secret with the same name. The URL includes `sslmode=verify-full&sslrootcert=system`. With `-e, --environment`, project secrets are injected as usual alongside the lease. Without `-e`, only the lease URL and the default system variables are injected. `--inherit-env` behaves as it does for other `relic run` commands. The URL is visible in the command's environment, so treat the command and its children as able to use the temporary role until it expires.

Relic drops the role when the command exits, fails or receives a handled signal. A small local ledger at `~/.config/relic/db-leases/` records only the vault item UUID, role name, process ID and expiry (mode `0600`, directory `0700`); it never stores passwords or URLs. If Relic is killed before cleanup, the role still expires at `VALID UNTIL`, and the next lease for the same item drops the leftover role before creating another. If the command created objects while acting as the temporary role, Relic reassigns them to the admin role before dropping it; cleanup failures are reported and retried on the next lease.

Database leases use the private vault, so they require your own local Relic login and reject `RELIC_SERVICE_TOKEN` and `RELIC_API_KEY`. They do not open an interactive terminal and do not replace `relic connect`.
