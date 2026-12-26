import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

const root = mkdtempSync(join(tmpdir(), "relic-session-"));

afterAll(() => {
  rmSync(root, { recursive: true, force: true });
});

const SESSION_MODULE = JSON.stringify(join(import.meta.dir, "session.ts"));

/** Runs a script against the real session functions, as a `relic` command of its own would. */
async function command<T>(home: string, body: string): Promise<T> {
  const script = `
    import { clearSession, getSessionFilePath, loadSession, saveSession } from ${SESSION_MODULE};
    const session = (jwtLength) => ({
      sessionToken: "synthetic-session-token",
      tokenType: "Bearer",
      expiresAt: Date.now() + 3_600_000,
      jwtToken: "j".repeat(jwtLength),
      jwtExpiresAt: Date.now() + 900_000,
    });
    ${body}
  `;
  const child = Bun.spawn([process.execPath, "--no-env-file", "-e", script], {
    // The config directory comes from the home folder, so the real one is never touched.
    env: { PATH: process.env.PATH ?? "", HOME: home, USERPROFILE: home, APPDATA: home },
    stdout: "pipe",
    stderr: "pipe",
  });
  const [output, errors, exitCode] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ]);
  if (exitCode !== 0) throw new Error(`The command failed with ${exitCode}: ${errors}`);
  return JSON.parse(output) as T;
}

const save = (milliseconds: number) => `
  const until = Date.now() + ${milliseconds};
  let saved = 0;
  do {
    // A new JWT is not always as long as the one before it.
    await saveSession(session(saved % 2 === 0 ? 900 : 700));
    saved++;
  } while (Date.now() < until);
  console.log(JSON.stringify({ saved, path: getSessionFilePath() }));
`;

const read = (milliseconds: number) => `
  const until = Date.now() + ${milliseconds};
  let reads = 0;
  let missing = 0;
  while (Date.now() < until) {
    reads++;
    if ((await loadSession())?.sessionToken !== "synthetic-session-token") missing++;
  }
  console.log(JSON.stringify({ reads, missing }));
`;

describe("commands that run side by side", () => {
  test("one that reads the session while others save it always finds it", async () => {
    const home = mkdtempSync(join(root, "home-"));
    const { path } = await command<{ path: string }>(home, save(0));

    const [first, second, ...readers] = await Promise.all([
      command<{ saved: number }>(home, save(1000)),
      command<{ saved: number }>(home, save(1000)),
      command<{ reads: number; missing: number }>(home, read(1200)),
      command<{ reads: number; missing: number }>(home, read(1200)),
    ]);

    expect(first.saved).toBeGreaterThan(50);
    expect(second.saved).toBeGreaterThan(50);
    for (const reader of readers) {
      expect(reader.reads).toBeGreaterThan(500);
      expect(reader.missing).toBe(0);
    }
    expect(readdirSync(dirname(path))).toEqual(["session.json"]);
    if (process.platform !== "win32") expect(statSync(path).mode & 0o777).toBe(0o600);
  }, 30_000);

  test("clearing the session removes what a stopped save left behind", async () => {
    const home = mkdtempSync(join(root, "home-"));
    const { path } = await command<{ path: string }>(home, save(0));
    const directory = dirname(path);
    writeFileSync(join(directory, "session.json.3f0d6c1e-8a52-4b7e-9c1d-2f6a7b8c9d0e.tmp"), "{}");
    writeFileSync(join(directory, "relic.db"), "");

    const { session } = await command<{ session: unknown }>(
      home,
      `await clearSession();
       console.log(JSON.stringify({ session: await loadSession() }));`,
    );

    expect(session).toBeNull();
    expect(readdirSync(directory)).toEqual(["relic.db"]);
  }, 30_000);
});
