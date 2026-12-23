import { readFileSync } from "node:fs";
import { join } from "node:path";
import { decryptSecret, unwrapProjectKeyWithServiceToken } from "../../../packages/crypto/index.ts";

interface TestVector {
  serviceToken: string;
  salt: string;
  encryptedPrivateKey: string;
  encryptedProjectKey: string;
  secrets: Array<{ key: string; encryptedValue: string; expectedValue: string }>;
}

const target = join(import.meta.dir, "..", "testdata", "test-vector.json");
const vector = JSON.parse(readFileSync(target, "utf8")) as TestVector;

const projectKey = await unwrapProjectKeyWithServiceToken(
  vector.encryptedProjectKey,
  vector.encryptedPrivateKey,
  vector.serviceToken,
  vector.salt,
);

for (const secret of vector.secrets) {
  const actual = await decryptSecret(projectKey, secret.encryptedValue, secret);
  if (actual !== secret.expectedValue) {
    throw new Error(`packages/crypto decrypted ${secret.key} to a different value than the vector`);
  }
}

console.log(`Verified ${vector.secrets.length} secrets with packages/crypto`);
