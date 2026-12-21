# Credential rotation

`relic rotate` creates a replacement credential at the provider, encrypts it into a new version of the Relic secret, optionally pushes the updated environment, and revokes the old credential only after you confirm. Rotation runs locally on your device: the old value is decrypted in memory, and the new value is encrypted before it is uploaded.

```bash
relic rotate <KEY> --provider <stripe|aws|postgres> -e <environment> [options]
```

## What happens

1. Relic decrypts the old secret value locally and asks the provider adapter to create a replacement.
2. The new value is encrypted with the project key and saved as a new secret version through the same bulk update path as `relic import`. Relic also updates the secret's `valueChangedAt` rotation timestamp.
3. With `--push` or `--push-target`, Relic runs `relic push` for each target after the new version is saved.
4. Relic asks for confirmation and then calls the adapter to revoke the old credential.

If saving the new value fails, Relic makes a best-effort attempt to remove the newly created credential. If a push fails, the old credential is not revoked. If you decline the revoke prompt, the old credential stays active. For PostgreSQL, where the password change is also the activation step, declining restores the previous secret version.

## Flags

| Flag                   | Description                                                            |
| ---------------------- | ---------------------------------------------------------------------- |
| `<key>`                | Secret key to rotate (required)                                        |
| `--provider <name>`    | `stripe`, `aws`, or `postgres` (required)                              |
| `-e, --environment`    | Environment name (required)                                            |
| `-f, --folder`         | Folder name (optional)                                                 |
| `-p, --project`        | Project ID (optional, defaults to `relic.toml` or `RELIC_PROJECT_ID`)  |
| `--push`               | Push to the targets configured under `[push]` in `relic.toml`          |
| `--push-target <name>` | Push to a target after saving (repeatable or comma separated)          |
| `-y, --yes`            | Confirm revoking the old credential without prompting (required in CI) |
| `--stripe-key-name`    | Stripe key name (defaults to `relic-<key>`)                            |
| `--stripe-key-id`      | Existing Stripe API key ID to revoke                                   |
| `--stripe-permissions` | Comma-separated Stripe permissions for the new key                     |
| `--stripe-context`     | Stripe account ID for the `Stripe-Context` header                      |
| `--aws-user-name`      | IAM user name (defaults to the caller)                                 |
| `--aws-region`         | AWS signing region for custom endpoints (global IAM uses `us-east-1`)  |
| `--postgres-role`      | PostgreSQL role name (defaults to the user in the secret URL)          |

Push targets can be configured in `relic.toml`:

```toml
[push]
targets = ["vercel", "github"]
```

```bash
relic rotate STRIPE_KEY --provider stripe -e production --stripe-key-name payments-key --push
relic rotate AWS_CREDENTIALS --provider aws -e production --aws-user-name app-user
relic rotate DATABASE_URL --provider postgres -e production
```

## Providers

Adapters live in `lib/rotate/` and implement `RotationAdapter` (`create`, `revoke`, optional `discard`), registered in `lib/rotate/index.ts`. Admin credentials come from the environment, never from command-line flags, and error messages redact credential values.

### Stripe restricted keys

The secret value must be a restricted API key (`rk_live_...` or `rk_test_...`). Relic uses Stripe's v2 IAM API keys endpoints with `Stripe-Version: 2026-12-16.preview`.

| Variable                 | Required | Description                                                             |
| ------------------------ | -------- | ----------------------------------------------------------------------- |
| `RELIC_STRIPE_ADMIN_KEY` | Yes      | Stripe key allowed to create and expire API keys                        |
| `RELIC_STRIPE_CONTEXT`   | No       | Account ID sent as `Stripe-Context` when acting on behalf of an account |

The new restricted key copies the old key's permissions from the key object. If the list response does not include permissions, pass `--stripe-permissions customer_read,charge_write`. Relic finds the old key by name (`--stripe-key-name`, default `relic-<key>`) among active keys, or uses `--stripe-key-id`. If more than one active key has the same name, Relic stops and lists the candidate IDs.

Live-mode secret key tokens can be returned as JWE ciphertext (`RSA-OAEP-256` + `A256GCM`). Relic generates an ephemeral RSA key pair locally, sends the public key in the create request, and decrypts the token in memory with the private key. Revocation calls the expire endpoint for the old key ID.

Required Stripe permissions:

- `api_key_write`, granted to the Stripe App (manifest permission) or restricted key that authenticates the request.
- As of the preview API, these managed API key endpoints are available to approved Stripe Apps; dashboard-created restricted keys for an arbitrary merchant account cannot be minted through Stripe's public API. If your account does not have access, rotate the key in the Stripe Dashboard and update the Relic secret.

### AWS IAM access keys

| Variable                | Required | Description                                                       |
| ----------------------- | -------- | ----------------------------------------------------------------- |
| `AWS_ACCESS_KEY_ID`     | Yes      | Admin access key ID                                               |
| `AWS_SECRET_ACCESS_KEY` | Yes      | Admin secret access key                                           |
| `AWS_SESSION_TOKEN`     | No       | Session token for temporary credentials                           |
| `AWS_REGION`            | No       | Signing region for custom endpoints (IAM global uses `us-east-1`) |
| `AWS_ENDPOINT_URL`      | No       | IAM-compatible endpoint (for example LocalStack)                  |

Supported secret value formats (the new value keeps the same format):

- JSON: `{"accessKeyId":"AKIA...","secretAccessKey":"..."}` (also accepts `AccessKeyId` / `SecretAccessKey`)
- Pair: `<accessKeyId>:<secretAccessKey>`

Relic signs IAM Query API requests locally with AWS Signature Version 4. `CreateAccessKey` creates the new key; `DeleteAccessKey` revokes the old access key ID parsed from the secret value. Pass `--aws-user-name` to rotate a user's key when the admin credentials are not that user. Without it, IAM defaults to the caller.

Required IAM permissions on the target user:

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Effect": "Allow",
      "Action": ["iam:CreateAccessKey", "iam:DeleteAccessKey"],
      "Resource": "arn:aws:iam::<account-id>:user/<iam-user>"
    }
  ]
}
```

An IAM user can have at most two access keys. Delete an unused key if `CreateAccessKey` returns `LimitExceeded`.

### PostgreSQL role passwords

| Variable                   | Required | Description                                                 |
| -------------------------- | -------- | ----------------------------------------------------------- |
| `RELIC_POSTGRES_ADMIN_URL` | Yes      | Connection URL for a role allowed to change the target role |

`psql` must be installed and on `PATH`. Relic parses the admin URL and passes host, port, user, password, database, and common SSL settings to `psql` through `PG*` environment variables, never as command arguments. The generated password is 32 random bytes encoded as base64url.

Supported secret value formats:

- Connection URL (`postgres://user:password@host:5432/db?sslmode=require`): the role defaults to the URL's user and the new value is the same URL with the new password.
- Bare password: pass `--postgres-role <role>`; the new value is the new password.

Relic sends `ALTER ROLE "<role>" WITH PASSWORD '<password>';` to `psql` on stdin. PostgreSQL has a single password per role, so applying the new password also invalidates the old one. Relic runs this statement only after confirmation; declining the prompt restores the previous secret version.

Required privileges for the admin role:

- Superuser, or
- The target role itself, or
- `CREATEROLE` plus `ADMIN OPTION` on the target role (PostgreSQL 16+ requires `ADMIN OPTION`):

```sql
GRANT app_role TO admin_role WITH ADMIN OPTION;
```

## Security properties

- Secret values are decrypted and generated in memory only. They are never written to disk, passed as process arguments, or included in output, errors, or telemetry.
- The new value is encrypted with the project key before `updateSecretBulk` uploads it.
- Provider admin credentials are read from environment variables. Error messages redact admin credentials and generated passwords.
- `relic rotate` runs entirely on your device; the Relic backend only receives the encrypted new secret version.
- Revocation is never automatic: it requires either an interactive confirmation or `--yes`.
