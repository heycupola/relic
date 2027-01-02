import { hasValidSignature, type Receipt, receiptFingerprint, receiptHash } from "./receipt";
import type { StoredReceipt } from "./store";

export type ReceiptProblem =
  /** Not a receipt, or one with fields that this version doesn't know. */
  | "unreadable"
  /** The content is not what was signed. */
  | "signature"
  /** Signed, but not with a key that the reader trusts. */
  | "unknown_key"
  /** It is not at the place in the chain that it says. */
  | "moved"
  /** The receipt before is missing. */
  | "gap"
  /** The receipt before is another one than when this was signed. */
  | "link"
  /** The end of a pass that no receipt before approved, or not with these terms. */
  | "pass";

export interface ReceiptCheck {
  sequence: number;
  problems: ReceiptProblem[];
}

export interface VerifyResult {
  ok: boolean;
  /** Fingerprints of the keys that signed, in order of appearance. */
  keys: string[];
  checks: ReceiptCheck[];
  /** Passes without a receipt of their end: active now, or their server was killed. */
  open: string[];
}

export interface VerifyOptions {
  /** Fingerprints that the reader trusts. */
  trusted: readonly string[];
  /** The whole chain of a device has to begin at 1. An export can be a part of it. */
  whole: boolean;
}

const termsOf = (receipt: Receipt): string => JSON.stringify(receipt.pass);

/** Checks receipts without a network, a login or the files of anybody else. */
export function verifyReceipts(
  stored: readonly StoredReceipt[],
  { trusted, whole }: VerifyOptions,
): VerifyResult {
  const keys = new Set<string>();
  const approvals = new Map<string, string>();
  const ended = new Set<string>();
  const checks: ReceiptCheck[] = [];
  let before: StoredReceipt | null = null;

  for (const item of stored) {
    const problems: ReceiptProblem[] = [];
    const { receipt, sequence } = item;
    const first: boolean = before === null;
    const follows: boolean = before !== null && before.sequence + 1 === sequence;
    if (first ? whole && sequence !== 1 : whole && !follows) problems.push("gap");

    if (!receipt) problems.push("unreadable");
    else {
      const fingerprint = receiptFingerprint(receipt.publicKey);
      keys.add(fingerprint);
      if (!hasValidSignature(receipt)) problems.push("signature");
      else if (!trusted.includes(fingerprint)) problems.push("unknown_key");
      const isBehind = before !== null && sequence <= before.sequence;
      if (isBehind || receipt.sequence !== sequence) problems.push("moved");
      const isLinked =
        sequence === 1
          ? receipt.previous === null
          : receipt.previous !== null &&
            (!follows || !before?.receipt || receiptHash(before.receipt) === receipt.previous);
      if (!isLinked) problems.push("link");

      const { id } = receipt.pass;
      if (receipt.end === null) {
        if (approvals.has(id)) problems.push("pass");
        approvals.set(id, termsOf(receipt));
      } else {
        const approved = approvals.get(id);
        // A part of a chain can begin after the approval.
        const isKnown = approved === undefined ? !whole : approved === termsOf(receipt);
        if (!isKnown || ended.has(id)) problems.push("pass");
        ended.add(id);
      }
    }
    checks.push({ sequence, problems });
    before = item;
  }
  return {
    ok: checks.every(({ problems }) => problems.length === 0),
    keys: [...keys],
    checks,
    open: [...approvals.keys()].filter((id) => !ended.has(id)),
  };
}
