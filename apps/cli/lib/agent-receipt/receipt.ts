import {
  createHash,
  createPrivateKey,
  createPublicKey,
  type KeyObject,
  sign,
  verify,
} from "node:crypto";

/**
 * A receipt is what Relic saw of one job pass. Each pass has two: one when it is approved and one
 * when it ends, so a server that was killed leaves a job without an end, not a job that nobody
 * knows of. Every receipt is signed and holds the hash of the one before.
 */
export const RECEIPT_TYPE = "relic.agent-receipt";
export const RECEIPT_VERSION = 1;
const SIGNATURE_CONTEXT = "relic-agent-receipt-v1\n";

export interface ReceiptEntry {
  /** Position of the [[agent.commands]] entry in relic.toml, from 1. Entries have no names. */
  rule: number;
  environment: string;
  /** `KEY` or `folder/KEY`, as in the policy. Never a value. */
  keys: string[];
  lease: string | null;
  output: string | null;
}

export interface ReceiptPass {
  id: string;
  projectId: string;
  /** The commit whose relic.toml was approved. Null when the file had other changes, or no Git. */
  policyCommit: string | null;
  entries: ReceiptEntry[];
  approvedAt: number;
  minutes: number;
  runs: number;
  endsOnSleep: boolean;
}

export interface ReceiptRun {
  rule: number;
  keys: string[];
  startedAt: number;
  endedAt: number;
  /** False when the command never started, for example because a key was missing. */
  started: boolean;
  exitCode: number | null;
  signal: string | null;
  timedOut: boolean;
  /** False when a temporary database role was left behind. Null without a lease. */
  leaseDropped: boolean | null;
}

export interface ReceiptEnd {
  endedAt: number;
  endedBy: string;
  runs: ReceiptRun[];
}

export interface Receipt {
  type: typeof RECEIPT_TYPE;
  version: typeof RECEIPT_VERSION;
  /** Position in the chain of this device, from 1. */
  sequence: number;
  /** SHA-256 of the receipt before. Null for the first one. */
  previous: string | null;
  cliVersion: string;
  /** Where the private key was: in the keychain of the system, or in a file. */
  keyStorage: "keychain" | "file";
  /** Ed25519 public key, base64url. */
  publicKey: string;
  pass: ReceiptPass;
  /** Null in the receipt of the approval. */
  end: ReceiptEnd | null;
  /** Ed25519 over everything above, base64url. */
  signature: string;
}

export type UnsignedReceipt = Omit<Receipt, "signature">;

/** JSON with sorted keys and without spaces (RFC 8785), for the values that a receipt can have. */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value === "boolean" || typeof value === "string") {
    return JSON.stringify(value);
  }
  if (typeof value === "number") {
    if (!Number.isSafeInteger(value)) throw new Error("A receipt has whole numbers only");
    return String(value);
  }
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (typeof value !== "object") throw new Error("A receipt has JSON values only");
  const fields = Object.entries(value as object)
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([key, entry]) => `${JSON.stringify(key)}:${canonicalJson(entry)}`);
  return `{${fields.join(",")}}`;
}

const signedBytes = (receipt: UnsignedReceipt): Buffer =>
  Buffer.from(SIGNATURE_CONTEXT + canonicalJson(receipt));

export function publicKeyOf(privateKey: KeyObject): string {
  return createPublicKey(privateKey).export({ format: "jwk" }).x!;
}

export function parsePrivateKey(pem: string): KeyObject {
  const key = createPrivateKey(pem);
  if (key.asymmetricKeyType !== "ed25519") throw new Error("Not a receipt key");
  return key;
}

/** What a person compares, in the form that SSH uses. */
export function receiptFingerprint(publicKey: string): string {
  const hash = createHash("sha256").update(Buffer.from(publicKey, "base64url")).digest("base64");
  return `SHA256:${hash.replace(/=+$/, "")}`;
}

export function signReceipt(receipt: UnsignedReceipt, privateKey: KeyObject): Receipt {
  const signature = sign(null, signedBytes(receipt), privateKey).toString("base64url");
  return { ...receipt, signature };
}

export function hasValidSignature({ signature, ...receipt }: Receipt): boolean {
  try {
    const key = createPublicKey({
      format: "jwk",
      key: { kty: "OKP", crv: "Ed25519", x: receipt.publicKey },
    });
    return verify(null, signedBytes(receipt), key, Buffer.from(signature, "base64url"));
  } catch {
    return false;
  }
}

/** What the next receipt holds of this one. */
export function receiptHash(receipt: Receipt): string {
  return createHash("sha256").update(canonicalJson(receipt)).digest("hex");
}

type Check = (value: unknown) => boolean;

const isText: Check = (value) => typeof value === "string" && value.length <= 1_024;
const isCount: Check = (value) => Number.isSafeInteger(value) && (value as number) >= 0;
const isFlag: Check = (value) => typeof value === "boolean";
const isHash: Check = (value) => typeof value === "string" && /^[0-9a-f]{64}$/.test(value);
const isInteger: Check = (value) => Number.isSafeInteger(value);
const orNull =
  (check: Check): Check =>
  (value) =>
    value === null || check(value);
const listOf =
  (check: Check): Check =>
  (value) =>
    Array.isArray(value) && value.every(check);
const oneOf =
  (...values: unknown[]): Check =>
  (value) =>
    values.includes(value);
/** Exactly these fields, so that nothing in a receipt goes unnoticed. */
const shape =
  (fields: Record<string, Check>): Check =>
  (value) =>
    typeof value === "object" &&
    value !== null &&
    Object.keys(value).length === Object.keys(fields).length &&
    Object.entries(fields).every(
      ([name, check]) =>
        Object.hasOwn(value, name) && check((value as Record<string, unknown>)[name]),
    );

const isReceiptShape = shape({
  type: oneOf(RECEIPT_TYPE),
  version: oneOf(RECEIPT_VERSION),
  sequence: isCount,
  previous: orNull(isHash),
  cliVersion: isText,
  keyStorage: oneOf("keychain", "file"),
  publicKey: isText,
  pass: shape({
    id: isText,
    projectId: isText,
    policyCommit: orNull(isText),
    entries: listOf(
      shape({
        rule: isCount,
        environment: isText,
        keys: listOf(isText),
        lease: orNull(isText),
        output: orNull(isText),
      }),
    ),
    approvedAt: isCount,
    minutes: isCount,
    runs: isCount,
    endsOnSleep: isFlag,
  }),
  end: orNull(
    shape({
      endedAt: isCount,
      endedBy: isText,
      runs: listOf(
        shape({
          rule: isCount,
          keys: listOf(isText),
          startedAt: isCount,
          endedAt: isCount,
          started: isFlag,
          exitCode: orNull(isInteger),
          signal: orNull(isText),
          timedOut: isFlag,
          leaseDropped: orNull(isFlag),
        }),
      ),
    }),
  ),
  signature: isText,
});

/** Null when this is not a receipt that this version knows. */
export function asReceipt(value: unknown): Receipt | null {
  return isReceiptShape(value) ? (value as Receipt) : null;
}
