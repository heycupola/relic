# Relic Kubernetes integration

A small in-cluster provider for [External Secrets Operator](https://external-secrets.io) (ESO). It authenticates to Relic with a service account token, fetches an environment's encrypted secrets from Relic, decrypts them inside the cluster using the same algorithms as [`packages/crypto`](../../packages/crypto), and returns a flat key/value map that an `ExternalSecret` can sync into a Kubernetes `Secret`.

```text
ExternalSecret ──▶ External Secrets Operator ──▶ relic-kubernetes (in-cluster)
                                                        │
                                                        │ POST /api/sa/secrets/export
                                                        │ Authorization: Bearer <service token>
                                                        ▼
                                                   Relic API (encrypted values only)
                                                        │
                                                        │ HKDF-SHA256 → RSA-OAEP-SHA256 → AES-256-GCM
                                                        ▼
                                              plaintext in pod memory ──▶ ESO ──▶ Kubernetes Secret
```

Relic never sees plaintext. The service token is sent only to the Relic API, and decrypted values stay in the provider pod's memory until they are returned over the in-cluster Service to ESO.

## What's in this directory

| Path                              | Description                                                              |
| --------------------------------- | ------------------------------------------------------------------------ |
| `*.go`                            | Provider service: Relic API client, decryption, HTTP server              |
| `testdata/test-vector.json`       | Test vector generated with `packages/crypto`                             |
| `scripts/generate-test-vector.ts` | Regenerates the test vector using `packages/crypto`                      |
| `scripts/verify-test-vector.ts`   | Verifies the test vector decrypts with `packages/crypto`                 |
| `scripts/kind-smoke.sh`           | End-to-end kind test with External Secrets Operator and a mock Relic API |
| `scripts/kind/mock-relic`         | Mock Relic export API used by the kind smoke test                        |
| `charts/relic-kubernetes`         | Helm chart for the provider                                              |
| `examples/`                       | Example `SecretStore`, `ExternalSecret`, and workload manifests          |
| `Dockerfile`                      | Static distroless image build                                            |

## Quick start

Relic publishes the provider image at `ghcr.io/heycupola/relic-kubernetes`. The chart defaults to that image tagged with the chart's `appVersion` (`0.1.0`), so you can install the chart without building anything.

Create a Relic service account and store its token in a Kubernetes Secret. Service accounts require a Pro or Team plan and are created by the project owner:

```bash
relic service-account create --name kubernetes-production --project <project-id>

kubectl create namespace relic-system
kubectl -n relic-system create secret generic relic-service-account \
  --from-literal=service-token='rsk_...'
```

Install the chart:

```bash
helm install relic-kubernetes apps/kubernetes/charts/relic-kubernetes \
  --namespace relic-system --create-namespace
```

Create the `SecretStore` and `ExternalSecret` in the namespace where your workload runs. The `ExternalSecret`'s `remoteRef.key` becomes the Relic environment name:

```bash
kubectl apply -f apps/kubernetes/examples/secret-store.yaml
kubectl apply -f apps/kubernetes/examples/external-secret.yaml
kubectl get externalsecret app-secrets
```

The provider exposes a flat JSON map for each environment, so the examples use `dataFrom.extract`. The synced `Secret` can be consumed like any other Kubernetes Secret:

```bash
kubectl apply -f apps/kubernetes/examples/deployment.yaml
```

### Building your own image

To use your own build instead of the published image, build and push it and override `image.repository` and `image.tag`:

```bash
docker build -t ghcr.io/your-org/relic-kubernetes:0.1.0 apps/kubernetes
docker push ghcr.io/your-org/relic-kubernetes:0.1.0

helm install relic-kubernetes apps/kubernetes/charts/relic-kubernetes \
  --namespace relic-system --create-namespace \
  --set image.repository=ghcr.io/your-org/relic-kubernetes \
  --set image.tag=0.1.0
```

### OIDC trust policies

If the service account has an OIDC policy, the provider must send an OIDC token alongside the service token. Add an `oidc-token` key to the existing Secret, or use a projected service account token file:

```bash
kubectl -n relic-system create secret generic relic-service-account \
  --from-literal=service-token='rsk_...' \
  --from-literal=oidc-token='<jwt>'
```

For tokens that rotate automatically, mount a projected token and set `RELIC_OIDC_TOKEN_FILE` with `extraVolumes`, `extraVolumeMounts`, and `extraEnv`. `RELIC_OIDC_TOKEN_FILE` is read on every request.

## Scoping an ExternalSecret

The provider accepts the same filters as Relic's export API: `folder`, `scope` (`client`, `server`, `shared`), `scopes`, and `keys`. Put them in the webhook URL:

```yaml
url: "http://relic-kubernetes.relic-system.svc.cluster.local:8080/v1/secrets?environment={{ .remoteRef.key }}&folder=backend&scope=server&keys=DATABASE_URL,REDIS_URL"
```

See `examples/filtered-secret-store.yaml`.

## HTTP API

| Method | Path                             | Description                                                                                                               |
| ------ | -------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| `GET`  | `/healthz`, `/readyz`            | Liveness and readiness probes                                                                                             |
| `GET`  | `/v1/secrets?environment=<name>` | Decrypted secrets for one environment as a flat JSON object                                                               |
| `POST` | `/v1/secrets`                    | Same, with a JSON body: `{"environmentName": "...", "folderName": "...", "scope": "...", "scopes": [...], "keys": [...]}` |

Query parameters: `environment` (required), `folder`, `scope`, `scopes` (comma separated), `keys` (comma separated). `environmentName` and `folderName` are accepted as aliases.

Responses:

- `200` with a JSON object such as `{"DATABASE_URL":"postgres://...","API_KEY":"..."}`. An empty environment returns `{}`.
- `400` for a missing/invalid environment or scope.
- `404` when Relic reports the environment or folder does not exist. ESO treats a `404` as a deleted secret and applies the `ExternalSecret`'s `deletionPolicy`.
- `401`, `402`, `403`, `409`, `429` passed through from Relic with its error message and code (for example `UNAUTHORIZED` or `PRO_PLAN_REQUIRED`).
- `502` when the Relic API is unreachable or returns an unexpected error.
- `500` with `DECRYPTION_FAILED` if the export cannot be decrypted, or `CONFIGURATION_ERROR` if the token configuration is broken.

Error bodies are JSON: `{"error": "...", "code": "..."}`. Responses set `Cache-Control: no-store`.

## Configuration

| Environment variable       | Required | Description                                                         |
| -------------------------- | -------- | ------------------------------------------------------------------- |
| `RELIC_SERVICE_TOKEN`      | Yes*     | Relic service account token                                         |
| `RELIC_SERVICE_TOKEN_FILE` | Yes*     | Path to a file containing the service token; read on every request  |
| `RELIC_OIDC_TOKEN`         | No       | OIDC token for a service account with an OIDC trust policy          |
| `RELIC_OIDC_TOKEN_FILE`    | No       | Path to a projected/rotated OIDC token file; read on every request  |
| `RELIC_API_URL`            | No       | Relic API base URL. Default: `https://strong-viper-562.convex.site` |
| `RELIC_API_TIMEOUT`        | No       | Timeout for Relic API requests. Default: `15s`                      |
| `LISTEN_ADDR`              | No       | Address to listen on. Default: `:8080`                              |

\* Set either `RELIC_SERVICE_TOKEN` or `RELIC_SERVICE_TOKEN_FILE`.

The Helm chart wires these from `relic.existingSecret` (default `relic-service-account`) using `service-token` and an optional `oidc-token` key. Key chart values:

| Value                   | Default                                | Description                                                                                |
| ----------------------- | -------------------------------------- | ------------------------------------------------------------------------------------------ |
| `replicaCount`          | `1`                                    | Provider replicas                                                                          |
| `image.repository`      | `ghcr.io/heycupola/relic-kubernetes`   | Provider image                                                                             |
| `image.tag`             | Chart `appVersion`                     | Provider image tag                                                                         |
| `relic.apiUrl`          | `https://strong-viper-562.convex.site` | Relic API base URL                                                                         |
| `relic.apiTimeout`      | `15s`                                  | Relic API request timeout                                                                  |
| `relic.existingSecret`  | `relic-service-account`                | Secret holding the service token                                                           |
| `relic.serviceTokenKey` | `service-token`                        | Key in that Secret for the service token                                                   |
| `relic.oidcTokenKey`    | `oidc-token`                           | Optional key in that Secret for an OIDC token                                              |
| `relic.serviceToken`    | `""`                                   | Creates a chart-managed Secret instead of using `existingSecret` (prefer `existingSecret`) |
| `service.port`          | `8080`                                 | In-cluster Service and container port                                                      |
| `networkPolicy.enabled` | `false`                                | Restrict ingress to `external-secrets` (and any `ingressFrom` peers)                       |

## Security notes

- **Encrypted in transit to Relic.** The provider only receives encrypted secret values, the encrypted project key, and the encrypted service account private key from Relic. Decryption happens in the pod.
- **Token handling.** The service token is sent as a bearer token to the Relic API and is never logged. Prefer `relic.existingSecret` over putting a token in Helm values.
- **No secret values in logs.** Request logs include the environment, secret count, status, and timing only.
- **Kubernetes Secrets are base64, not encrypted.** Enable [encryption at rest](https://kubernetes.io/docs/tasks/administer-cluster/encrypt-data/) for Secrets, and restrict `get`/`list` on the synced Secrets with RBAC.
- **In-cluster endpoint.** The provider Service is plain HTTP inside the cluster and does not authenticate callers. Restrict who can reach it with a `NetworkPolicy` (the chart includes an optional one) and keep it off public ingress.
- **The provider pod needs the token.** Anyone who can exec into or read the pod's secret can use the service account. Apply the same RBAC and admission controls you would to any secret-reading controller.

## Development and tests

```bash
cd apps/kubernetes
go test ./...
go vet ./...
```

The Go tests decrypt `testdata/test-vector.json`, which was generated with `packages/crypto` using the real service account flow (`createServiceAccountKeys`, `createProjectKey`, `encryptSecret`). That proves the Go implementation matches Relic's HKDF-SHA256, RSA-OAEP-SHA256, and AES-256-GCM formats.

To verify the vector from the TypeScript side (run `bun install` at the repo root or in `packages/crypto` first):

```bash
bun apps/kubernetes/scripts/verify-test-vector.ts
```

To regenerate the vector with fresh keys:

```bash
bun apps/kubernetes/scripts/generate-test-vector.ts
```

Run the provider locally against the Relic API:

```bash
cd apps/kubernetes
RELIC_SERVICE_TOKEN='rsk_...' go run .
curl -s 'http://localhost:8080/v1/secrets?environment=production' | jq
```

Helm chart checks:

```bash
helm lint apps/kubernetes/charts/relic-kubernetes
helm template relic-kubernetes apps/kubernetes/charts/relic-kubernetes --namespace relic-system
```

### Kind smoke test

With Docker, `kind`, `kubectl`, Helm, Go, `jq`, and `python3` available, run the end-to-end test:

```bash
./apps/kubernetes/scripts/kind-smoke.sh
```

It creates a temporary kind cluster, deploys a mock Relic API backed by the test vector, installs External Secrets Operator and the provider chart, syncs `examples/external-secret.yaml`, verifies every synced Kubernetes Secret value matches the vector, and checks that the provider logs contain no plaintext or service token. The cluster is deleted when the script exits.

## Publishing the image (maintainers)

`.github/workflows/kubernetes-image.yml` builds and pushes `ghcr.io/heycupola/relic-kubernetes` for `linux/amd64` and `linux/arm64` on `kubernetes-v*` tags (or a manual `workflow_dispatch`), after checking that the version matches `appVersion` in `charts/relic-kubernetes/Chart.yaml`. The first push creates a private GitHub Container Registry package; the repository owner must set its visibility to Public once in the package settings on GitHub so users can pull the image without credentials.

## Limitations

- One `ExternalSecret` maps to one Relic environment (`remoteRef.key`). Create one `ExternalSecret` per environment and namespace.
- The provider is read-only. Pushing Kubernetes Secrets back to Relic is not supported.
- ESO's webhook provider cannot list secrets, so the provider returns the whole environment in one response and ESO's `dataFrom.extract` syncs it. Use `folder`, `scope`, and `keys` filters to narrow what a namespace receives.
- The examples use the `external-secrets.io/v1` API. On older ESO versions, change `apiVersion` to `external-secrets.io/v1beta1`.
