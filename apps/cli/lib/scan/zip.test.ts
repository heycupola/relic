import { describe, expect, test } from "bun:test";
import { buildZip } from "./test-zip";
import { isBinaryData, isZip, readZipEntries, ZipError } from "./zip";

const decoder = new TextDecoder();

describe("readZipEntries", () => {
  test("reads stored and deflated entries", async () => {
    const zip = await buildZip([
      { name: "build/1_Setup.txt", content: "setup line\nsecond line\n" },
      { name: "build/2_Test.txt", content: "failure line\n", deflate: true },
      { name: "empty/", content: "" },
    ]);

    expect(isZip(zip)).toBe(true);
    const entries = await readZipEntries(zip);

    expect(entries.map((entry) => entry.name)).toEqual(["build/1_Setup.txt", "build/2_Test.txt"]);
    expect(decoder.decode(entries[0]!.data)).toBe("setup line\nsecond line\n");
    expect(decoder.decode(entries[1]!.data)).toBe("failure line\n");
  });

  test("rejects non-zip input and oversized entries", async () => {
    expect(readZipEntries(new TextEncoder().encode("plain text"))).rejects.toThrow(ZipError);

    const zip = await buildZip([{ name: "big.txt", content: "x".repeat(2000) }]);
    expect(readZipEntries(zip, { maxEntryBytes: 100 })).rejects.toThrow("exceeds the size limit");
  });
});

describe("zip helpers", () => {
  test("detects zip signatures and binary data", () => {
    expect(isZip(new Uint8Array([0x50, 0x4b, 0x03, 0x04]))).toBe(true);
    expect(isZip(new Uint8Array([0x50, 0x4b, 0x01, 0x02]))).toBe(false);

    expect(isBinaryData(new TextEncoder().encode("hello"))).toBe(false);
    expect(isBinaryData(new Uint8Array([104, 105, 0, 106]))).toBe(true);
  });
});
