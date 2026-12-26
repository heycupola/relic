import { describe, expect, test } from "bun:test";
import type { Environment, EnvironmentData } from "./api";
import {
  findByIdOrName,
  type LocationApi,
  looksLikeId,
  resolveLocationNames,
  slugOf,
} from "./location";

const ENV_ID = "k17dhc0gzsnm3xa3bngkkyeg9s6y8dxr";
const STAGING_ID = "k17e2n8qv4wp6t0r3m5c7x9b1d2f4h6j";
const FOLDER_ID = "j97a5hgrbk9s4y2yh9fmd7p9qx6z0wyh";

function fakeApi() {
  const calls: string[] = [];
  const api: LocationApi = {
    async getProjectEnvironments(projectId) {
      calls.push(`environments:${projectId}`);
      return [
        { id: "k17000000000000000000000000000aa", name: "development", projectId },
        { id: ENV_ID, name: "Production", projectId },
        { id: STAGING_ID, name: "Staging EU", projectId },
      ] as Environment[];
    },
    async getEnvironmentData(environmentId) {
      calls.push(`data:${environmentId}`);
      return {
        folders: [{ id: FOLDER_ID, name: "api", environmentId }],
        secrets: [],
      } as unknown as EnvironmentData;
    },
  };
  return { api, calls };
}

describe("looksLikeId", () => {
  test("accepts a document ID and refuses names", () => {
    expect(looksLikeId(ENV_ID)).toBe(true);
    for (const name of ["production", "dev", "Production2", "my-long-environment-name-here", ""]) {
      expect(looksLikeId(name)).toBe(false);
    }
  });
});

describe("slugOf", () => {
  test("is the slug the server stores for a name", () => {
    expect(slugOf("  My Env ")).toBe("my-env");
    expect(slugOf("my-env")).toBe("my-env");
    expect(slugOf("API (v2)")).toBe("api-v2");
  });
});

describe("findByIdOrName", () => {
  const items = [
    { id: "a", name: "b" },
    { id: "b", name: "c" },
  ];

  test("prefers the ID over a name that reads the same", () => {
    expect(findByIdOrName(items, "b", (item) => item.name === "b")?.id).toBe("b");
  });

  test("falls back to the name", () => {
    expect(findByIdOrName(items, "c", (item) => item.name === "c")?.id).toBe("b");
    expect(findByIdOrName(items, "x", (item) => item.name === "x")).toBeUndefined();
  });
});

describe("resolveLocationNames", () => {
  test("names cost no request and come back as typed", async () => {
    const { api, calls } = fakeApi();
    const typed = { environment: "PRODUCTION", folder: "Api" };
    expect(await resolveLocationNames(api, "p1", typed)).toEqual(typed);
    expect(calls).toEqual([]);
  });

  test("an environment ID becomes the stored name", async () => {
    const { api, calls } = fakeApi();
    expect(await resolveLocationNames(api, "p1", { environment: ENV_ID })).toEqual({
      environment: "Production",
    });
    expect(calls).toEqual(["environments:p1"]);
  });

  test("a folder name is kept beside an environment ID", async () => {
    const { api, calls } = fakeApi();
    expect(await resolveLocationNames(api, "p1", { environment: ENV_ID, folder: "Api" })).toEqual({
      environment: "Production",
      folder: "Api",
    });
    expect(calls).toEqual(["environments:p1"]);
  });

  test("a folder ID is looked up in the environment, given by name or by ID", async () => {
    for (const environment of ["production", ENV_ID]) {
      const { api, calls } = fakeApi();
      expect(await resolveLocationNames(api, "p1", { environment, folder: FOLDER_ID })).toEqual({
        environment: "Production",
        folder: "api",
      });
      expect(calls).toEqual(["environments:p1", `data:${ENV_ID}`]);
    }
  });

  test("an environment typed as its slug is found, as the server finds it", async () => {
    const { api, calls } = fakeApi();
    const typed = { environment: "staging-eu", folder: FOLDER_ID };
    expect(await resolveLocationNames(api, "p1", typed)).toEqual({
      environment: "Staging EU",
      folder: "api",
    });
    expect(calls).toEqual(["environments:p1", `data:${STAGING_ID}`]);
  });

  test("an ID that matches nothing is passed on for the server to refuse", async () => {
    const { api } = fakeApi();
    const unknownEnvironment = { environment: "k17zzzzzzzzzzzzzzzzzzzzzzzzzzzzz" };
    expect(await resolveLocationNames(api, "p1", unknownEnvironment)).toEqual(unknownEnvironment);

    const unknownFolder = { environment: "production", folder: "j97zzzzzzzzzzzzzzzzzzzzzzzzzzzzz" };
    expect(await resolveLocationNames(api, "p1", unknownFolder)).toEqual({
      environment: "Production",
      folder: unknownFolder.folder,
    });
  });
});
