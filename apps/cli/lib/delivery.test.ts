import { describe, expect, mock, test } from "bun:test";
import type { AuthMode, RunOptions, SecretFetchOptions } from "../commands/run";
import { deliverSecrets, mergePersonal } from "./delivery";
import type { VaultLink } from "./vault-model";
import type { VaultRecord } from "./vault-store";

const target = { projectId: "proj", environmentId: "dev1", environment: "development" };
const link: VaultLink = { ...target, as: "API_TOKEN", field: "value", override: false };
const item = (...links: VaultLink[]): VaultRecord => ({
  id: "fixture",
  name: "Private",
  kind: "api",
  revision: 1,
  updatedAt: 123,
  fields: { value: "private fixture", key_id: "do not inject" },
  links,
});

describe("private links", () => {
  test("expired links block their selection only and never fall back to a shared value", () => {
    const expired = item({ ...link, override: true });
    expired.fields.expires_at = "2020-01-01T00:00:00Z";
    expect(() => mergePersonal({ API_TOKEN: "team" }, [expired], target)).toThrow("expired");
    const profile = { ...target, profile: "worker" };
    expect(mergePersonal({}, [expired, item({ ...link, profile: "worker" })], profile).count).toBe(
      1,
    );
  });

  test("can deliberately reference one field in two projects under different aliases", () => {
    const second = { ...target, projectId: "proj2", environmentId: "dev2" };
    const records = [item(link, { ...link, ...second, as: "TOKEN" })];
    expect(mergePersonal({}, records, target)).toEqual({
      count: 1,
      secrets: { API_TOKEN: "private fixture" },
    });
    expect(mergePersonal({}, records, second)).toEqual({
      count: 1,
      secrets: { TOKEN: "private fixture" },
    });
  });

  test("an override can only replace an exact, existing output", () => {
    const base = { API_TOKEN: "team fixture", KEEP: "unchanged" };
    const records = [item({ ...link, override: true })];
    expect(mergePersonal(base, records, target)).toEqual({
      count: 2,
      secrets: { API_TOKEN: "private fixture", KEEP: "unchanged" },
    });
    expect(base.API_TOKEN).toBe("team fixture");
    expect(() => mergePersonal({}, records, target)).toThrow("changed");
    expect(() => mergePersonal(base, [item(link)], target)).toThrow("changed");
    expect(() => mergePersonal({ api_token: "" }, [item(link)], target)).toThrow("changed");
  });

  test("profile, folder, root and environment are disjoint", () => {
    const profile = { ...link, profile: "worker" };
    const folder = { ...link, folder: "worker", as: "ONLY_FOLDER" };
    const records = [item(profile, folder)];
    expect(mergePersonal({}, records, { ...target, profile: "worker" }).secrets).toEqual({
      API_TOKEN: "private fixture",
    });
    expect(mergePersonal({}, records, { ...target, folder: "worker" }).secrets).toEqual({
      ONLY_FOLDER: "private fixture",
    });
    for (const selection of [
      target,
      { ...target, profile: "other" },
      { ...target, projectId: "other", profile: "worker" },
      { ...target, environment: "local", folder: "worker" },
    ]) {
      expect(() => mergePersonal({}, records, selection)).toThrow("No personal links");
    }
    expect(() =>
      mergePersonal({}, [item(link)], { ...target, environmentId: "replacement" }),
    ).toThrow("replaced");
  });

  test("concurrent duplicate links, invalid fields and unsafe destinations fail closed", () => {
    for (const records of [
      [item(link), item(link)],
      [item(link), item({ ...link, as: "api_token" })],
      [item({ ...link, as: "RELIC_PASSWORD" })],
      [item({ ...link, field: "missing" })],
    ])
      expect(() => mergePersonal({}, records, target)).toThrow();
  });
});

describe("launch delivery", () => {
  test("without an opt-in, preserves the original source and never applies any links", async () => {
    const base = { count: 1, secrets: { TEAM: "fixture" } };
    const load = mock(async () => base);
    const source = { environment: "production", folder: "db", project: "proj" };
    expect(await deliverSecrets(source, "session", false, load)).toBe(base);
    expect(load).toHaveBeenCalledWith(source, undefined);
  });

  test("profiles request only the intended source keys, for every authentication mode", async () => {
    const options: RunOptions = {
      environment: "dev",
      project: "proj",
      profile: {
        name: "api",
        environment: "dev",
        bindings: [
          { key: "URL", folder: "db", as: "DATABASE_URL" },
          { key: "TOKEN", as: "API_TOKEN" },
        ],
      },
    };
    for (const mode of ["session", "service_token", "api_key"] as const) {
      const load = mock(async (source: RunOptions, selection?: SecretFetchOptions) => {
        expect([...selection!.keys!]).toEqual(source.folder ? ["URL"] : ["TOKEN"]);
        expect(source.project).toBe("proj");
        expect(source.environment).toBe("dev");
        return { secrets: { URL: "db", TOKEN: "api", UNSELECTED: "ignore" }, count: 3 };
      });
      expect(await deliverSecrets(options, mode, false, load)).toEqual({
        count: 2,
        secrets: { DATABASE_URL: "db", API_TOKEN: "api" },
      });
      expect(load).toHaveBeenCalledTimes(2);
    }
  });

  test("denies personal execution before reading any values if the context is wrong", async () => {
    const load = mock(async () => ({ secrets: {}, count: 0 }));
    const cases: Array<[AuthMode, boolean, Partial<RunOptions>]> = [
      ["session", true, {}],
      ["api_key", false, {}],
      ["service_token", false, {}],
      ["session", false, { environment: "production" }],
      ["session", false, { environment: "staging" }],
      ["session", false, { scope: "server" }],
      ["session", false, { folder: "" }],
    ];
    for (const [mode, ci, options] of cases) {
      await expect(
        deliverSecrets({ environment: "dev", personal: true, ...options }, mode, ci, load),
      ).rejects.toThrow();
    }
    expect(load).not.toHaveBeenCalled();
  });
});
