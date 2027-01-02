# @repo/backend

Convex backend for Relic. Provides the database schema, server functions, HTTP routes, authentication, billing, and email infrastructure.

## Tech Stack

- **Convex** -- Serverless database and backend functions
- **Better Auth** -- Authentication (Google, GitHub OAuth, passkeys, device flow, organizations, SSO, SCIM)
- **Autumn** -- Subscription billing and usage-based add-ons (on Stripe)
- **Resend** -- Transactional email (React Email templates)
- **@convex-dev/rate-limiter** -- Rate limiting

## Exports

Re-exported from `index.ts` for use by other packages:

```typescript
import { api, internal } from "@repo/backend";
import type { Doc, Id } from "@repo/backend";
```

Enums: `ApiKeyScope`, `EmailKind`, `ErrorSeverity`, `SecretValueType`.

## Schema

| Table                        | Description                                                |
| ---------------------------- | ---------------------------------------------------------- |
| `project`                    | Projects with encrypted key, archive status, owner         |
| `projectShare`               | Project sharing (encrypted key and role per person)        |
| `organizationPlan`           | Organizations that may own projects                        |
| `environment`                | Environments per project (dev, staging, production)        |
| `folder`                     | Folders within environments                                |
| `secret`                     | Encrypted secrets with scope, tags, soft delete            |
| `secretHistory`              | Previous encrypted secret versions                         |
| `rotationDigestSubscription` | Rotation digest preferences                                |
| `emailNotice`                | One-time email reminders that were already sent            |
| `keyRotation`                | Key rotation audit records                                 |
| `actionLog`                  | Full audit trail for all actions                           |
| `consumer`                   | What reads the keys of a project, and its confirmed state  |
| `consumerKeys`               | The day each consumer last read each key                   |
| `consumerDay`                | Key names per consumer and day, kept for 90 days           |
| `usageSetting`               | Whether an organization or owner records usage             |
| `apiKey`                     | Hashed API keys with scopes and expiration                 |
| `serviceAccount`             | CI/CD service accounts with OIDC policies                  |
| `onboarding`                 | User onboarding data (source, team size)                   |
| `processedWebhook`           | Webhook idempotency records                                |
| `billingSync`                | Pending Autumn usage sync per user                         |
| `deletedAccount`             | Anonymized records of deleted accounts                     |
| `unlockMethod`               | Copies of the private key for a recovery code or a passkey |
| `deviceLink`                 | Ten-minute requests of a device for the private key        |

## HTTP Routes

| Method   | Path                      | Description                                               |
| -------- | ------------------------- | --------------------------------------------------------- |
| GET/POST | `/api/auth/sso/*`         | Better Auth SSO plugin routed to the `ssoNode.ts` action  |
| POST     | `/api/auth/sign-in/sso`   | Better Auth SSO sign-in routed to the `ssoNode.ts` action |
| POST     | `/api/secrets/export`     | Export encrypted values (API key)                         |
| POST     | `/api/secrets/names`      | List names and scopes (API key)                           |
| GET      | `/api/user/keys`          | Get user crypto keys (API key auth)                       |
| POST     | `/api/sa/secrets/export`  | Export encrypted values (service account)                 |
| POST     | `/api/sa/secrets/names`   | List names and scopes (service account)                   |
| POST     | `/api/sa/rotation/status` | Check rotation status (service account)                   |
| POST     | `/webhook/autumn`         | Autumn webhook, schedules a plan refresh                  |
| POST     | `/webhook/resend`         | Resend email webhook (Svix signature)                     |
| GET      | `/health`                 | Health check                                              |

Better Auth registers the remaining `/api/auth/*` routes in the default Convex runtime. `/api/auth/sso/*` and `/api/auth/sign-in/sso` route to the Node action in `ssoNode.ts` because `@better-auth/sso` depends on Node APIs. Every `/api/sa/` route requires a bearer service token. The server hashes the token for lookup and also checks the OIDC token if the account has a trust policy. OIDC does not replace the service token.

## Server Functions

| Module                   | Scope                                                                                                               |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------- |
| `user.ts`                | Current user, checkout/portal links, account deletion, cron emails                                                  |
| `billing.ts`             | Plan refresh from Autumn, usage sync, billing overview                                                              |
| `organizationBilling.ts` | Team checkout, billing portal, member count sync and cancellation                                                   |
| `userKey.ts`             | Encryption key storage, rotation and password changes                                                               |
| `unlockMethod.ts`        | Recovery code and passkeys that open the private key                                                                |
| `deviceLink.ts`          | A signed-in device gets the private key from another one                                                            |
| `project.ts`             | Project CRUD, archive/unarchive, plan-gated creation                                                                |
| `projectShare.ts`        | Collaborator sharing, revocation, atomic key rotation                                                               |
| `organizationProject.ts` | Organization projects, members waiting for a key, turning an organization's plan on or off                          |
| `serviceAccount.ts`      | Service accounts, OIDC policies, token validation                                                                   |
| `environment.ts`         | Environment CRUD, protection, reordering                                                                            |
| `environmentShare.ts`    | Read-only environment snapshots                                                                                     |
| `accessRequest.ts`       | Scoped access grants, protected environment grants, break-glass                                                     |
| `preview.ts`             | Expiring development previews                                                                                       |
| `folder.ts`              | Folder CRUD                                                                                                         |
| `secret.ts`              | Secret CRUD, soft delete/restore, bulk operations, export                                                           |
| `secretHistory.ts`       | Secret version history and rollback                                                                                 |
| `usage.ts`               | Which app reads which key, retiring an app, turning recording off                                                   |
| `timeline.ts`            | Point-in-time environment comparison and restore                                                                    |
| `vault.ts`               | Personal vault items and development links                                                                          |
| `rotation.ts`            | Rotation policies, status, and digests                                                                              |
| `apiKey.ts`              | API key creation, revocation, validation                                                                            |
| `actionLog.ts`           | Audit log queries (by resource, by user)                                                                            |
| `audit.ts`               | SIEM audit export and signed webhook delivery                                                                       |
| `organization.ts`        | Organization SSO domain verification, SCIM deprovisioning, rotations                                                |
| `ssoNode.ts`             | Better Auth SSO plugin handler running in a Convex Node action                                                      |
| `deviceAuth.ts`          | Device code OAuth flow (code generation, polling, approval)                                                         |
| `emails.ts`              | Scheduled email delivery                                                                                            |
| `resend.ts`              | Email rendering and sending (React Email templates)                                                                 |
| `webhook.ts`             | Webhook idempotency                                                                                                 |
| `crons.ts`               | Preview/grant cleanup, plan reconcile (02:00), restriction emails (03:00), webhook and usage cleanup, weekly digest |
| `rateLimiter.ts`         | Rate limit configuration                                                                                            |

## Lib

| Module             | Description                                              |
| ------------------ | -------------------------------------------------------- |
| `plans.ts`         | Plan limits, add-on prices, grace period and access math |
| `autumn.ts`        | Thin Autumn SDK wrapper (the only module that calls it)  |
| `data.ts`          | Shared database loaders                                  |
| `middleware.ts`    | Authenticated query/mutation/action builders             |
| `unlockMethods.ts` | Deletes private key copies, finds the caller's passkeys  |
| `access.ts`        | Permission and ownership checks                          |
| `types.ts`         | Shared types, enums, constants                           |
| `errors.ts`        | Error formatting and HTTP error responses                |
| `crypto.ts`        | API key and service token generation and hashing         |
| `oidc.ts`          | OIDC token validation for service accounts               |
| `svix.ts`          | Webhook signature verification                           |
| `rateLimit.ts`     | Rate limit definitions                                   |
| `site.ts`          | Site URL resolution                                      |
| `logger.ts`        | Structured logging                                       |

## Access Control

Project access checks depend on the operation. `getProjectRole` in `lib/access.ts` returns `owner`, `admin`, `editor`, `viewer`, or nothing. Owners and organization admins manage a project, including its members and service accounts. Editors change its contents. Personal shares are always `viewer`. For shared project access, the backend checks that:

1. Resource exists
2. Project not archived
3. User owns the project or has an active share
4. Shared access to a personal project requires it to be within the owner's plan

An organization can own projects only while it has an active `organizationPlan` row, which `internal.organizationProject._setOrganizationPlan` writes. After the plan ends and the grace period passes, its projects are read-only.

## Billing

Entitlements live on the user record (`hasPro`, `planDowngradedAt`) and are checked inside the same mutation that creates a project or share, so limits cannot be raced. Autumn is the source of truth for the subscription:

- Checkout and billing portal links are created through `lib/autumn.ts`.
- The Autumn webhook, and `billing.refreshMyPlan` after checkout, schedule `billing._refreshPlan`, which reads the customer from Autumn and applies it.
- Paid add-on usage (extra projects, extra shares, organization members) is reported to Autumn by a single-flight `billingSync` job that only sends the delta.
- An organization is its own Autumn customer, `org_<organizationId>`. `organizationBilling.ts` starts and refreshes its Team subscription and stores the result in `organizationPlan`. `isSubscribed` tells it apart from a plan set by hand with `organizationProject._setOrganizationPlan`, which Autumn never ends.

| Plan                                | Price                       | Projects                             | Collaborators per project | Add-ons                                  | SSO and SCIM |
| ----------------------------------- | --------------------------- | ------------------------------------ | ------------------------- | ---------------------------------------- | ------------ |
| Free                                | $0                          | 1                                    | Sharing not available     | --                                       | No           |
| Pro (`pro_plan`)                    | $9/month                    | 5                                    | 5                         | $2 per extra project, $1 per extra share | Yes          |
| New Pro (`pro_12`, `pro_12_yearly`) | $12/month or $120/year      | 5                                    | 2, no more can be added   | $2 per extra project                     | No           |
| Team (`team`)                       | $10/person/month, minimum 3 | Unlimited, owned by the organization | Every member              | --                                       | Yes          |
| No plan                             | --                          | 0                                    | Sharing not available     | --                                       | No           |

The new Pro and "No plan" apply only after the launch date below. `pro_plan` subscribers keep their price and limits. The Autumn plan and the trial end of each subscriber are stored in `userPlan`; a Pro user without a row is on `pro_plan`.

A downgrade starts a 7-day grace period. After it ends, collaborators keep access only to the newest project within the Free allowance. Owners keep access to all their projects and can archive extras or upgrade. Active Pro is also required to add an SSO provider, generate a SCIM token, or enable protection on an environment; signing in with an existing SSO provider and already-protected environments keep working after a downgrade. A daily cron re-checks paying and grace-period users against Autumn (a safety net for missed webhooks), then emails affected owners.

An account without a plan is read-only: it can read, export, and delete its data, but not add or change anything.

Required environment variables: `AUTUMN_SECRET_KEY`, `AUTUMN_WEBHOOK_SECRET`.

### Launching the new pricing

The launch date is `NEW_PRICING_LAUNCH` in `convex/lib/plans.ts`. The environment variable `NEW_PRICING_LAUNCHED_AT` (ISO 8601) replaces it, and `off` brings Free and the $9 Pro back.

1. The plans live in `convex/lib/autumnPlans.ts`: `pro_12`, `pro_12_yearly` and `team`, with the prices from `convex/lib/plans.ts`. Each production deploy runs `billing:_setUpPlans`, which creates the missing ones in the deployment's Autumn account, never changes an existing one, and fails when a price differs. Team seats are prepaid, because usage-based seats would only be billed at the end of the period, and not at all after an immediate cancellation. Checkout adds the 7-day trial.
2. Try changes in the Autumn sandbox first. Without `--apply` the script only lists what is missing:

   ```bash
   AUTUMN_SECRET_KEY=... bun scripts/create-autumn-plans.ts
   ```

   Before an organization on Team moves to Enterprise, cancel its subscription.

3. Release the website together with the date, since the public price list doesn't read it. New accounts then start without a plan and can take the trial of the new Pro, and organizations can start Team.
4. Set `FREE_PLAN_ENDS_AT` at least 30 days ahead. Existing Free accounts keep the plan until then.
5. Send the notice. It goes out once per account and refuses to run with less than 30 days left. Start with the dry run, which only counts:

   ```bash
   bunx convex run billing:_announceFreeEnd '{"dryRun": true}' --prod
   ```

## Structure

```text
├── index.ts                # Re-exports api, types, enums
├── convex/
│   ├── schema.ts           # Database schema
│   ├── http.ts             # HTTP routes
│   ├── crons.ts            # Scheduled jobs
│   ├── auth.ts             # Better Auth setup
│   ├── ssoNode.ts          # Better Auth SSO plugin in Convex Node action
│   ├── auth.config.ts      # Auth configuration
│   ├── convex.config.ts    # Convex component config
│   ├── billing.ts          # Plan refresh and usage sync
│   ├── user.ts, project.ts, projectShare.ts, serviceAccount.ts, organization.ts, ...
│   ├── betterAuth/         # Local Better Auth component
│   └── lib/
│       ├── plans.ts        # Pricing and limits
│       ├── autumn.ts       # Autumn SDK wrapper
│       ├── access.ts, data.ts, middleware.ts, errors.ts, ...
│       └── emails/         # React Email templates
└── test/                   # convex-test suites
```

## Development

```bash
bun run dev              # Start Convex dev server
bun run test             # Run tests
bun run test:watch       # Watch mode
```
