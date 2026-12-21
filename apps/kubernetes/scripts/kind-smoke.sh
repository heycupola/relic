#!/usr/bin/env bash
# End-to-end smoke test for the Relic Kubernetes integration on a local kind
# cluster. It runs a mock Relic API backed by the checked-in test vector,
# installs External Secrets Operator and the provider Helm chart, syncs an
# ExternalSecret, and verifies every synced value matches the vector.
#
# Requirements: docker, kind, kubectl, helm, go, jq, python3.
set -euo pipefail

APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
CLUSTER_NAME="${KIND_CLUSTER_NAME:-relic-kubernetes-smoke-$$}"
ESO_CHART_VERSION="${ESO_CHART_VERSION:-3.0.0}"
PROVIDER_IMAGE="relic-kubernetes:kind-smoke"
MOCK_IMAGE="relic-mock:kind-smoke"
TMP_DIR="$(mktemp -d)"
CREATED_CLUSTER=0

cleanup() {
  if [ "$CREATED_CLUSTER" = "1" ]; then
    kind delete cluster --name "$CLUSTER_NAME" >/dev/null 2>&1 || true
  fi
  rm -rf "$TMP_DIR"
}
trap cleanup EXIT

for tool in docker kind kubectl helm go jq python3; do
  if ! command -v "$tool" >/dev/null 2>&1; then
    echo "missing required tool: $tool" >&2
    exit 1
  fi
done

echo "Building provider and mock images..."
docker build -q -t "$PROVIDER_IMAGE" "$APP_DIR" >/dev/null
cp "$APP_DIR/testdata/test-vector.json" "$TMP_DIR/test-vector.json"
(
  cd "$APP_DIR"
  CGO_ENABLED=0 go build -o "$TMP_DIR/mock-relic" ./scripts/kind/mock-relic
)
cat > "$TMP_DIR/Dockerfile" <<'EOF'
FROM scratch
COPY mock-relic /mock-relic
COPY test-vector.json /test-vector.json
ENTRYPOINT ["/mock-relic"]
EOF
docker build -q -t "$MOCK_IMAGE" "$TMP_DIR" >/dev/null

echo "Creating kind cluster $CLUSTER_NAME..."
kind create cluster --name "$CLUSTER_NAME" --wait 120s >/dev/null
CREATED_CLUSTER=1

echo "Installing External Secrets Operator $ESO_CHART_VERSION..."
helm repo add external-secrets https://charts.external-secrets.io >/dev/null 2>&1 || true
helm repo update >/dev/null
ESO_APP_VERSION="$(helm show chart external-secrets/external-secrets --version "$ESO_CHART_VERSION" | awk '/^appVersion:/ {gsub(/"/, "", $2); print $2}')"
ESO_IMAGE="ghcr.io/external-secrets/external-secrets:${ESO_APP_VERSION}"
docker pull -q "$ESO_IMAGE" >/dev/null
kind load docker-image "$PROVIDER_IMAGE" "$MOCK_IMAGE" "$ESO_IMAGE" --name "$CLUSTER_NAME" >/dev/null
helm install external-secrets external-secrets/external-secrets \
  --namespace external-secrets --create-namespace \
  --version "$ESO_CHART_VERSION" --wait --timeout 120s >/dev/null

echo "Deploying mock Relic API and provider..."
cat > "$TMP_DIR/mock-relic.yaml" <<'EOF'
apiVersion: v1
kind: Namespace
metadata:
  name: relic-system
---
apiVersion: apps/v1
kind: Deployment
metadata:
  name: relic-mock
  namespace: relic-system
spec:
  replicas: 1
  selector:
    matchLabels:
      app: relic-mock
  template:
    metadata:
      labels:
        app: relic-mock
    spec:
      containers:
        - name: mock
          image: relic-mock:kind-smoke
          imagePullPolicy: Never
          ports:
            - containerPort: 8080
          readinessProbe:
            httpGet:
              path: /healthz
              port: 8080
---
apiVersion: v1
kind: Service
metadata:
  name: relic-mock
  namespace: relic-system
spec:
  ports:
    - port: 8080
      targetPort: 8080
  selector:
    app: relic-mock
EOF
kubectl apply -f "$TMP_DIR/mock-relic.yaml" >/dev/null
kubectl -n relic-system wait --for=condition=Available deploy/relic-mock --timeout=60s >/dev/null

SERVICE_TOKEN="$(jq -r '.serviceToken' "$APP_DIR/testdata/test-vector.json")"
kubectl -n relic-system create secret generic relic-service-account \
  --from-literal=service-token="$SERVICE_TOKEN" >/dev/null
helm install relic-kubernetes "$APP_DIR/charts/relic-kubernetes" \
  --namespace relic-system \
  --set image.repository=relic-kubernetes \
  --set image.tag=kind-smoke \
  --set image.pullPolicy=Never \
  --set relic.apiUrl=http://relic-mock.relic-system.svc.cluster.local:8080 \
  --wait --timeout 90s >/dev/null

echo "Syncing an ExternalSecret..."
kubectl apply -f "$APP_DIR/examples/secret-store.yaml" >/dev/null
kubectl apply -f "$APP_DIR/examples/external-secret.yaml" >/dev/null
READY=""
for _ in $(seq 1 30); do
  READY="$(kubectl get externalsecret app-secrets -o jsonpath='{.status.conditions[?(@.type=="Ready")].status}' 2>/dev/null || true)"
  if [ "$READY" = "True" ]; then
    break
  fi
  sleep 2
done
if [ "$READY" != "True" ]; then
  echo "ExternalSecret did not become Ready" >&2
  kubectl get externalsecret app-secrets -o yaml >&2 || true
  exit 1
fi

kubectl get secret app-secrets -o json > "$TMP_DIR/app-secrets.json"
python3 - "$APP_DIR/testdata/test-vector.json" "$TMP_DIR/app-secrets.json" <<'PY'
import base64
import json
import sys

vector = json.load(open(sys.argv[1]))
secret = json.load(open(sys.argv[2]))["data"]
expected = {item["key"]: item["expectedValue"] for item in vector["secrets"]}
if set(secret) != set(expected):
    raise SystemExit(f"key mismatch: got {sorted(secret)}, want {sorted(expected)}")
for key, want in expected.items():
    got = base64.b64decode(secret[key]).decode("utf-8")
    if got != want:
        raise SystemExit(f"value mismatch for {key}: {got!r} != {want!r}")
print(f"All {len(expected)} synced Kubernetes Secret values match the test vector")
PY

kubectl -n relic-system logs deploy/relic-kubernetes > "$TMP_DIR/provider.log"
python3 - "$APP_DIR/testdata/test-vector.json" "$TMP_DIR/provider.log" <<'PY'
import json
import sys

vector = json.load(open(sys.argv[1]))
logs = open(sys.argv[2], encoding="utf-8").read()
for item in vector["secrets"]:
    value = item["expectedValue"]
    if len(value) >= 8 and value in logs:
        raise SystemExit(f"provider logs leaked plaintext for {item['key']}")
if vector["serviceToken"] in logs:
    raise SystemExit("provider logs leaked the service token")
PY

echo "Kind smoke test passed"
