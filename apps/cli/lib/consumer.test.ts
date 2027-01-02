import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { chmod, mkdir, mkdtemp, realpath, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describeConsumer, getDeviceId, repositoryFromRemote } from "./consumer";

const SECRET = "MARKED_4821";

let dir: string;
beforeEach(async () => {
  dir = await realpath(await mkdtemp(join(tmpdir(), "relic-consumer-")));
});
afterEach(() => rm(dir, { recursive: true, force: true }));

async function write(path: string, content: string) {
  const file = join(dir, path);
  await mkdir(join(file, ".."), { recursive: true });
  await writeFile(file, content);
}
const remote = (url: string) =>
  `[core]\n\tbare = false\n[remote "fork"]\n\turl = git@github.com:someone/else.git\n[remote "origin"]\n\turl = ${url}\n\tfetch = +refs/heads/*:refs/remotes/origin/*\n[branch "main"]\n\tremote = origin\n`;
const describeAt = (path: string, env: NodeJS.ProcessEnv = {}, reader?: "app" | "agent") =>
  describeConsumer(reader, { env, cwd: join(dir, path), configDir: join(dir, "config") });

test.each([
  ["https://github.com/heycupola/fono.git", "heycupola/fono"],
  [`https://user:${SECRET}@github.com/heycupola/fono`, "heycupola/fono"],
  [`https://github.com/heycupola/fono?token=${SECRET}`, "heycupola/fono"],
  ["git@github.com:heycupola/fono.git", "heycupola/fono"],
  ["ssh://git@gitlab.com:2222/heycupola/apps/fono.git", "heycupola/apps/fono"],
  ["work:heycupola/fono.git", "heycupola/fono"],
])("reads the name from %s", (url, name) => {
  expect(repositoryFromRemote(url)).toBe(name);
});

test.each([
  "/Users/can/fono.git",
  "file:///Users/can/fono",
  "../fono",
  "C:\\can\\fono",
  "C:/can/fono",
])("takes no name from the path %s", (url) => expect(repositoryFromRemote(url)).toBeUndefined());

describe("the app that reads", () => {
  test("is the repository around relic.toml, on this device", async () => {
    await write("repo/.git/config", remote(`https://x:${SECRET}@github.com/heycupola/fono.git`));
    await write("repo/apps/web/relic.toml", 'project_id = "p"\n');
    await write("repo/apps/web/src/index.ts", "");
    const info = await describeAt("repo/apps/web/src");
    expect(info).toMatchObject({ kind: "repository", repository: "heycupola/fono" });
    expect(info.deviceId).toBe((await getDeviceId(join(dir, "config")))!);
    expect(JSON.stringify(info)).not.toContain(SECRET);
    expect(JSON.stringify(info)).not.toContain(dir);
    expect(await describeAt("repo", {}, "agent")).toMatchObject({
      kind: "agent",
      repository: "heycupola/fono",
    });
  });

  test("is found from a worktree too", async () => {
    await write("repo/.git/config", remote("git@github.com:heycupola/fono.git"));
    await write("repo/.git/worktrees/fix/commondir", "../..\n");
    await write("fix/.git", `gitdir: ${join(dir, "repo/.git/worktrees/fix")}\n`);
    expect((await describeAt("fix")).repository).toBe("heycupola/fono");
  });

  test("is named by its folder without a remote, and only next to relic.toml", async () => {
    await write("fono/relic.toml", 'project_id = "p"\n');
    await write("notes/file", "");
    expect((await describeAt("fono")).repository).toBe("fono");
    expect((await describeAt("notes")).repository).toBeUndefined();
  });

  test("is the repository alone in CI", async () => {
    expect(await describeAt(".", { CI: "true", GITHUB_REPOSITORY: "heycupola/fono" })).toEqual({
      kind: "ci",
      repository: "heycupola/fono",
    });
  });

  test("leaves the device out when a token reads", async () => {
    const info = await describeConsumer("app", { token: true, env: {}, cwd: dir, configDir: dir });
    expect(info).toEqual({ kind: "repository", repository: undefined });
    expect(await stat(join(dir, "device-id")).catch(() => null)).toBeNull();
  });

  test("is nobody when a person looks or a scan runs", async () => {
    expect(await describeConsumer("inspect")).toEqual({ kind: "inspect" });
  });
});

describe("the device ID", () => {
  test("is made once, also by commands that start together", async () => {
    const config = join(dir, "config");
    const ids = await Promise.all(Array.from({ length: 5 }, () => getDeviceId(config)));
    expect(new Set(ids.filter(Boolean)).size).toBe(1);
    expect((await stat(join(config, "device-id"))).mode & 0o777).toBe(0o600);
  });

  test("is left out when the folder can't be written", async () => {
    if (process.getuid?.() === 0) return;
    await mkdir(join(dir, "locked"));
    await chmod(join(dir, "locked"), 0o500);
    expect(await getDeviceId(join(dir, "locked"))).toBeUndefined();
  });
});
