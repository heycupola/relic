import { randomUUID } from "node:crypto";
import { link, mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { getConfigDir } from "@repo/auth";
import pkg from "../../package.json";
import { loadReceiptKey, type ReceiptKeychain } from "./key";
import {
  asReceipt,
  publicKeyOf,
  type Receipt,
  RECEIPT_TYPE,
  RECEIPT_VERSION,
  type ReceiptEnd,
  receiptHash,
  type ReceiptPass,
  signReceipt,
} from "./receipt";

export const RECEIPT_DIR = "agent-receipts";
const RECEIPT_FILE = /^(\d{8})\.json$/;
const MAX_RECEIPT_BYTES = 4 * 1024 * 1024;
const WRITE_ATTEMPTS = 20;

export function receiptDirectory(configDir = getConfigDir()): string {
  return join(configDir, RECEIPT_DIR);
}

const fileName = (sequence: number) => `${String(sequence).padStart(8, "0")}.json`;

async function sequences(directory: string): Promise<number[]> {
  let names: string[];
  try {
    names = await readdir(directory);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw err;
  }
  return names
    .flatMap((name) => RECEIPT_FILE.exec(name)?.[1] ?? [])
    .map(Number)
    .sort((a, b) => a - b);
}

/** One receipt as it is on disk. Null when it can't be read as one. */
async function readReceipt(directory: string, sequence: number): Promise<Receipt | null> {
  const path = join(directory, fileName(sequence));
  if (Bun.file(path).size > MAX_RECEIPT_BYTES) return null;
  try {
    return asReceipt(JSON.parse(await readFile(path, "utf8")));
  } catch {
    return null;
  }
}

export interface StoredReceipt {
  sequence: number;
  /** Null when the file was damaged. */
  receipt: Receipt | null;
}

/** The chain of this device, oldest first. */
export async function readReceipts(directory = receiptDirectory()): Promise<StoredReceipt[]> {
  const stored: StoredReceipt[] = [];
  for (const sequence of await sequences(directory)) {
    stored.push({ sequence, receipt: await readReceipt(directory, sequence) });
  }
  return stored;
}

/** The public key of this device. Null when it has written no receipt yet. */
export async function devicePublicKey(
  directory = receiptDirectory(),
  keychain?: ReceiptKeychain,
): Promise<string | null> {
  const last = (await sequences(directory)).at(-1);
  if (last === undefined) return null;
  const used = (await readReceipt(directory, last))?.keyStorage ?? null;
  const key = await loadReceiptKey(directory, used, { create: false, keychain });
  return key && publicKeyOf(key.privateKey);
}

/** Writes the receipts of the job passes of this device. */
export class ReceiptStore {
  constructor(
    private readonly directory = receiptDirectory(),
    private readonly keychain?: ReceiptKeychain,
  ) {}

  /**
   * Adds a receipt at the end of the chain. Two servers can write at the same time: the name of a
   * file is its place, a place is taken once, and the second one goes on behind the first.
   */
  async append(pass: ReceiptPass, end: ReceiptEnd | null): Promise<Receipt> {
    await mkdir(this.directory, { recursive: true, mode: 0o700 });
    for (let attempt = 0; attempt < WRITE_ATTEMPTS; attempt++) {
      const last = (await sequences(this.directory)).at(-1) ?? 0;
      const before = last === 0 ? null : await readReceipt(this.directory, last);
      if (last > 0 && !before) throw new Error("The newest receipt is damaged");
      const key = await loadReceiptKey(this.directory, before?.keyStorage ?? null, {
        create: true,
        keychain: this.keychain,
      });
      const receipt = signReceipt(
        {
          type: RECEIPT_TYPE,
          version: RECEIPT_VERSION,
          sequence: last + 1,
          previous: before && receiptHash(before),
          cliVersion: pkg.version,
          keyStorage: key!.storage,
          publicKey: publicKeyOf(key!.privateKey),
          pass,
          end,
        },
        key!.privateKey,
      );
      if (await this.place(receipt)) return receipt;
    }
    throw new Error("Could not add a receipt");
  }

  /** False when another process took this place first. */
  private async place(receipt: Receipt): Promise<boolean> {
    const temporary = join(this.directory, `.${randomUUID()}.tmp`);
    try {
      await writeFile(temporary, `${JSON.stringify(receipt, null, 2)}\n`, {
        mode: 0o600,
        flag: "wx",
      });
      await link(temporary, join(this.directory, fileName(receipt.sequence)));
      return true;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "EEXIST") return false;
      throw err;
    } finally {
      await rm(temporary, { force: true });
    }
  }
}
