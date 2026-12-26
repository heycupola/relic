import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { rename } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { removeLeftovers, replaceFile } from "./files";

const root = mkdtempSync(join(tmpdir(), "relic-files-"));

afterAll(() => {
  rmSync(root, { recursive: true, force: true });
});

function directory(name: string): string {
  return mkdtempSync(join(root, `${name}-`));
}

function busy(code: string): NodeJS.ErrnoException {
  return Object.assign(new Error(`${code}: the file is in use`), { code });
}

describe("replaceFile", () => {
  test("writes the content and leaves nothing else in the directory", async () => {
    const dir = directory("new");
    const path = join(dir, "session.json");

    await replaceFile(path, '{"a":1}');

    expect(readFileSync(path, "utf8")).toBe('{"a":1}');
    expect(readdirSync(dir)).toEqual(["session.json"]);
  });

  test.skipIf(process.platform === "win32")(
    "the new file is 0600, also over one that others could read",
    async () => {
      const path = join(directory("mode"), "session.json");
      writeFileSync(path, "old", { mode: 0o644 });

      await replaceFile(path, "new");

      expect(readFileSync(path, "utf8")).toBe("new");
      expect(statSync(path).mode & 0o777).toBe(0o600);
    },
  );

  test("a failed write keeps the old file and removes its temporary one", async () => {
    const dir = directory("failed");
    const path = join(dir, "session.json");
    writeFileSync(path, "old");

    const failure = replaceFile(path, "new", {
      rename: async () => {
        throw busy("EIO");
      },
    });

    await expect(failure).rejects.toThrow("EIO");
    expect(readFileSync(path, "utf8")).toBe("old");
    expect(readdirSync(dir)).toEqual(["session.json"]);
  });

  test("fails without a directory, as a write in place does", async () => {
    const path = join(root, "missing", "session.json");

    await expect(replaceFile(path, "new")).rejects.toMatchObject({ code: "ENOENT" });
  });

  test("on Windows, tries again while another process has the file open", async () => {
    const dir = directory("busy");
    const path = join(dir, "session.json");
    const failures = [busy("EPERM"), busy("EBUSY"), busy("EACCES")];
    let attempts = 0;

    await replaceFile(path, "new", {
      platform: "win32",
      rename: async (from, to) => {
        attempts++;
        const failure = failures.shift();
        if (failure) throw failure;
        await rename(from, to);
      },
    });

    expect(attempts).toBe(4);
    expect(readFileSync(path, "utf8")).toBe("new");
    expect(readdirSync(dir)).toEqual(["session.json"]);
  });

  test("on Windows, gives up after five tries", async () => {
    const dir = directory("stuck");
    let attempts = 0;

    const failure = replaceFile(join(dir, "session.json"), "new", {
      platform: "win32",
      rename: async () => {
        attempts++;
        throw busy("EBUSY");
      },
    });

    await expect(failure).rejects.toMatchObject({ code: "EBUSY" });
    expect(attempts).toBe(5);
    expect(readdirSync(dir)).toEqual([]);
  });

  test.each([
    ["linux", "EBUSY"],
    ["darwin", "EACCES"],
    ["win32", "ENOENT"],
  ] as const)("on %s, %s is not tried again", async (platform, code) => {
    let attempts = 0;

    const failure = replaceFile(join(directory("once"), "session.json"), "new", {
      platform,
      rename: async () => {
        attempts++;
        throw busy(code);
      },
    });

    await expect(failure).rejects.toMatchObject({ code });
    expect(attempts).toBe(1);
  });
});

describe("removeLeftovers", () => {
  test("removes the temporary files of this file only", async () => {
    const dir = directory("leftovers");
    const path = join(dir, "session.json");
    for (const name of [
      "session.json",
      "session.json.3f0d6c1e-8a52-4b7e-9c1d-2f6a7b8c9d0e.tmp",
      "session.json.other.tmp",
      "session.json.bak",
      "session.jsonx.tmp",
      "password-meta.json.3f0d6c1e-8a52-4b7e-9c1d-2f6a7b8c9d0e.tmp",
      "relic.db",
    ]) {
      writeFileSync(join(dir, name), "x");
    }

    await removeLeftovers(path);

    expect(readdirSync(dir).sort()).toEqual([
      "password-meta.json.3f0d6c1e-8a52-4b7e-9c1d-2f6a7b8c9d0e.tmp",
      "relic.db",
      "session.json",
      "session.json.bak",
      "session.jsonx.tmp",
    ]);
  });

  test("does nothing without a directory", async () => {
    await expect(removeLeftovers(join(root, "missing", "session.json"))).resolves.toBeUndefined();
  });
});
