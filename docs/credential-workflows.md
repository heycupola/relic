# Credential workflows: implementation and rollout plan

The unit of organization is still a project. The unit of delivery is the set of
keys a particular process needs. The unit of authorization depends on the key
that was shared. These three things must not be interchangeable.

## Outcomes

1. A single-service repository using `relic run -e development` needs no edit,
   migration, login change, or new setup wizard.
2. An API and a worker can consume the same source under different names.
   `relic where` explains the declared relationships without unlocking a value.
3. A developer can use a personal sandbox credential in several local projects.
   Editing the repository alone cannot request anything from the private vault.
4. A teammate can request selected values for a short period without receiving
   the project key or a permanent share. A grant is not an environment role.
5. A human can review an agent's requested operation outside the model, save a
   credential from a browser, and find credentials from a desktop palette.

## Compatibility contract

- Keep the existing project, environment, folder, secret, share and service
  account records. Do not rewrite ciphertext, change the runtime default, or
  reinterpret an existing folder as a role.
- Extend the CLI additively. No implicit profile, fallback to another
  environment, automatic inheritance of a personal vault, or automatic remote
  write. Old clients keep the original view.
- Profiles are versioned configuration, **not** permission boundaries. Existing
  project members still possess the project key. A profile controls delivery to
  a child, not what a principal can independently decrypt.
- Credentials are sensitive even when only a title, hostname or username is
  involved. Keep personal titles, fields and bindings inside the encrypted
  payload. Use existing client crypto, authenticated APIs and the native runner.
  Never place plaintext in repository config, audit metadata, telemetry, errors,
  process arguments or browser persistence.

## Work packages and dependencies

### 1. Selection, configuration and reverse lookup

Introduce an explicit, allowlisted projection in `relic.toml`:

```toml
project_id = "your-project-id"

[profiles.api]
environment = "development"

[profiles.api.keys]
DATABASE_URL = "database/URL"
STRIPE_SECRET_KEY = "STRIPE_SECRET_KEY"

[profiles.worker.keys]
POSTGRES_URL = "database/URL"
```

Each output maps to one root or folder key in the chosen environment. A pinned
environment and a different `-e` conflict; an unpinned profile needs `-e`.
Disallow ambiguous paths, implicit wildcards, reserved output names, conflicting
filters and cross-project overrides. Group reads by folder and fail the whole
operation if any source is missing. A projection is not a string substitution
language. Folder renames can invalidate a path; they cannot redirect it to the
root. Print names and locations, never values, in suggestions and reverse lookup.

Use one resolver for `run`, `shell`, `check`, `secrets` and `push`. A planned
push must contain only the projection. Never prune remote keys from a partial
view. A check still calls only names endpoints. Distinguish declared use from a
successful deployment or observed runtime use. Preserve CI authentication and
OIDC checks on every source read. Pass a profile through the editor integration.

### 2. Private vault and links

Store one opaque envelope per item, with a stable random reference, owner,
revision, update timestamp, encrypted payload and separately wrapped data key.
Never use a project's key for private items. Bind payloads to their owner,
reference, format and revision; reject stale writes and mismatched records.
Unlock on the client. Key replacement must rewrap records or fail atomically;
password changes that retain the key pair require no migration. Drain account
records on deletion. Bound input sizes and paginate reads.

Support API credentials, logins, database connections, SSH keys, certificates,
small files and secure notes as validated field sets. Minimize output: metadata
by default; any reveal needs a specific field and an explicit human action.
Create and edit with masked input or a bounded stdin protocol, never value
flags. Changing a credential keeps its reference and field links.

Store a binding in the private item, not the repository. Bind it to project ID,
environment ID, environment name, exact profile or folder, output name, field
and intent (add or override). Require `--personal`, a user session and a
development allowlist. Prevent duplicate destinations and accidental shadowing.
No inheritance into CI, agent tools or platform push. Validate that the live
environment still exists and belongs to the selected project before use.

### 3. Requests and scoped delivery

A requester submits an explicit project, environment, folder and key list.
Keep pending requests separate from project membership. Owners review the
requester and exact selection, then deny or encrypt a bounded snapshot locally
with a fresh key wrapped for the requester. Grant only the selected snapshot.
Record transitions without secret material. Expiry and revocation are checked
server-side on every fetch. Do not grant access to catalog, history or project
key endpoints. Tie grants to the intended identity and invalidate stale grants.
Use an explicit grant execution path; no transparent permission escalation.

This cannot recall values already read by a recipient, invalidate credentials
at a provider or stop an already running process. For those guarantees use
provider-issued temporary credentials or an operation-specific broker. Keep
long-lived environment roles out of the old project key model.

For read-only access to an entire environment, `env share` creates an independent
encrypted publication for one verified recipient. It never creates a project
share. Each publication carries the reviewed account, environment, revision and
source fingerprint inside the encrypted payload. Recompute the fingerprint on
publish and fetch. Require an explicit owner refresh after changes; don't publish
future keys implicitly. Remove copies on revocation, environment deletion or
account deletion. This leaves existing project access and legacy clients intact.

### 3b. Protected environments

An owner can mark an environment as protected. Reading a protected environment
through `run`, `shell`, `push` or `history --reveal` then requires either a
time-limited protected-read grant approved by a second active project member
or a break-glass override with a written reason that notifies every owner.
Both reuse the existing access request and scoped grant records and approval
surface rather than adding a parallel permission system. Enforcement happens
where ciphertext and wrapped keys are released: session and API-key exports,
history reveal, environment data reads, service accounts, previews and
environment publications. Grants, uses and overrides are recorded in the
project audit log, protected reads bypass the local CLI cache, and service
tokens are refused. See [protected environments](https://docs.withrelic.com/guides/protected-environments)
for the CLI workflow, scope rules and limits.

### 4. Development lifecycle

- **Previews:** private, expiring selections of live development sources, not
  clones of production. Record stable source IDs and an explicit allowlist; no
  plaintext copies. Refuse missing, replaced, expired or inaccessible sources.
  Name collisions with real environments must not cause silent substitution.
- **Time travel:** use retained secret history for a names-only change plan.
  Restore only a reviewed selection, atomically, through the same access,
  history, cache and audit paths as rollback. Mark gaps as unavailable; do not
  invent historical values, silently resurrect removed folders or widen scopes.
- **Onboarding:** derive requirements from templates and the existing scanner.
  Show missing names and proposed next steps. Requests are explicit; never run
  a command taken from an untrusted configuration file without user intent.

### 5. Agent, desktop and browser

- **Account passkeys:** enroll a discoverable WebAuthn credential from a fresh
  account session. Verify against the configured web origin and require device
  user verification before creating a session. CLI sign-in still requires
  separate device approval. Never use the passkey as a vault key.
- **MCP:** an operator-controlled approval policy outside model input. Show the
  exact command and context locally before decryption. A denial, timeout,
  unavailable prompt or changed request must not silently authorize execution.
  Keep existing redaction and command checks. Approval is not a sandbox.
- **macOS:** a small native window, menu bar and search client for the CLI. Use argument
  arrays and stdin, bound output, handle lock, empty and unavailable states.
  No second key store. Do not put decrypted values in logs or notifications.
- **Chrome:** an explicit save-only popup and a narrow native-messaging host.
  No ambient page inspection, content scripts, clipboard monitoring, remote
  scripts, stored form contents or read-back endpoint. Accept one validated
  message from an allowed extension. Return only a success or failure receipt.
- **Optional Fill:** a separate Fill tab in the Chrome extension, with its own
  native host (`com.withrelic.browser_fill`) and allowlist variable. Require an
  explicit action, a pinned top-level document, an exact HTTPS origin and native
  login selection and confirmation on macOS. Do not submit.
- **Connect:** interactive, confirmed PostgreSQL and SSH clients for individual
  personal items. Expired items aren't delivered. See [connection limits](connect.md).
- **Receipts:** successful deployments can opt into [local, names-only
  history](deployment-receipts.md). Do not conflate this with a live provider check.

## Verification and release gates

Web reference for 0.12: [desktop homepage (dark) and mobile sign-in (light)](./relic-0.12-web.webp).

1. Unit tests: invalid configuration, collisions, absent sources, aliasing,
   multi-folder order, environment pins, empty strings and inherited properties.
   Check existing non-profile flows and CLI help for regressions.
2. Client/server tests: Alice versus Bob, stale writes, wrong identity, empty
   vault, key rotation, account deletion, tampered envelope, invalid inputs,
   expiry, revocation and denial. Use synthetic credentials only.
3. Integration tests: injected variables equal the approved selection, never
   an entire folder by fallback. A names-only check never needs a private key.
   Remote writes require existing confirmation and are tested with fakes.
4. Exercise native protocols with test fixtures. Build the desktop application,
   inspect the popup and error states, and document manual device tests.
5. Before shipping, deploy additive backend functions to a staging deployment
   first, test against old and new clients, then release clients. Do not enable
   by default or publish browser/native binaries from this development task.
   For rollback, disable new entry points while retaining the encrypted tables
   and the key-rotation and deletion protections. Never drop users' vault data.

## Separate follow-ups

Migrating existing project collaborators to live roles isolated by environment requires a versioned key
migration, rewrapping for every eligible recipient, service account and history
entry, offline-client handling, and a tested rollback window. Defer that switch
until those safety gates exist. The read-only publication workflow doesn't
change what existing collaborators can decrypt. Recovery codes, passkey unlocking and
device links are described in the [whitepaper](../apps/docs/security/whitepaper.mdx#other-ways-to-open-the-private-key). Third-party passkey storage, signing, provider-side rotation and mobile recovery need their own consent
model and integration testing.
