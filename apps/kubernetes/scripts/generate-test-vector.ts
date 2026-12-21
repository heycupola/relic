import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import {
  createProjectKey,
  createServiceAccountKeys,
  encryptSecret,
} from "../../../packages/crypto/index.ts";

// This token is only for the checked-in test vector. It is not a real Relic
// credential and must never be used with a real service account.
const serviceToken = "rsk_test_vector_kubernetes_00000000000000000000000000000000";

const plaintexts: Array<{ key: string; value: string }> = [
  {
    key: "DATABASE_URL",
    value: "postgres://relic:test-password@db.internal:5432/app?sslmode=require",
  },
  {
    key: "STRIPE_SECRET_KEY",
    value: "sk_test_51KubernetesTestVector0000000000000000000000000000000000000000",
  },
  {
    key: "TLS_CERT",
    value:
      "-----BEGIN CERTIFICATE-----\n" +
      "MIIBkTCB+wIJAKubernetesTestVectorExampleCertificateNotARealKey\n" +
      "-----END CERTIFICATE-----",
  },
  {
    key: "UNICODE_VALUE",
    value: "pässwörd-🔐-日本語",
  },
  {
    key: "LONG_VALUE",
    value: "relic-kubernetes-test-vector-".repeat(64),
  },
  {
    key: "JSON_BLOB",
    value: '{"quote":"he said \\"hi\\"","newline":"line1\\nline2","html":"<tag>&"}',
  },
  {
    key: "WHITESPACE_VALUE",
    value: "  leading and trailing spaces  \n",
  },
];

const serviceAccount = await createServiceAccountKeys(serviceToken);
const { projectKey, encryptedProjectKey } = await createProjectKey(serviceAccount.publicKey);

const secrets = [];
for (const { key, value } of plaintexts) {
  secrets.push({
    key,
    encryptedValue: await encryptSecret(projectKey, value),
    expectedValue: value,
  });
}

const vector = {
  description:
    "Test vector generated with packages/crypto. Go tests in apps/kubernetes decrypt it to prove compatibility with the Relic service account crypto.",
  serviceToken,
  publicKey: serviceAccount.publicKey,
  salt: serviceAccount.salt,
  encryptedPrivateKey: serviceAccount.encryptedPrivateKey,
  encryptedProjectKey,
  secrets,
};

const target = join(import.meta.dir, "..", "testdata", "test-vector.json");
mkdirSync(dirname(target), { recursive: true });
writeFileSync(target, `${JSON.stringify(vector, null, 2)}\n`);
console.log(`Wrote ${secrets.length} encrypted secrets to ${target}`);
