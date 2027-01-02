import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { createTempRepo, type TempRepo } from "../lib/guard/test-repo";
import { annotations, checkPolicy, exitCodeOf, renderPolicyCheck } from "./policy";

const ENTRY = (name: string) =>
  `[[agent.commands]]\ncommand = ["bun", "${name}"]\nenvironment = "development"\nkeys = ["A"]\n`;
const BASE = `project_id = "p"\n\n${ENTRY("test")}`;

let repo: TempRepo;
beforeEach(async () => {
  repo = await createTempRepo();
  await repo.write("relic.toml", BASE);
  await repo.commit("policy");
  await repo.git("checkout", "-q", "-b", "change");
});
afterEach(() => repo.cleanup());

const reviews = (list: object[], head = "abc") => ({
  env: { GITHUB_TOKEN: "t", GITHUB_EVENT_PATH: "event.json" },
  readFile: async () =>
    JSON.stringify({
      pull_request: { number: 7, head: { sha: head } },
      repository: { full_name: "heycupola/fono" },
    }),
  fetch: async (url: string | URL | Request) => {
    expect(String(url)).toStartWith(
      "https://api.github.com/repos/heycupola/fono/pulls/7/reviews?per_page=100",
    );
    return Response.json(String(url).endsWith("page=1") ? list : []);
  },
});
const review = (login: string, state: string, commit_id = "abc") => ({
  user: { login },
  state,
  commit_id,
});

describe("relic policy check", () => {
  test("compares the files on disk, or a commit, with where the change began", async () => {
    const check = (options = {}) => checkPolicy({ base: "main", ...options }, repo.dir);
    expect(exitCodeOf(await check())).toBe(0);

    await repo.write("relic.toml", `${BASE}\n${ENTRY("start")}`);
    expect(exitCodeOf(await check())).toBe(2);
    expect(exitCodeOf(await check({ head: "HEAD" }))).toBe(0);
    await repo.commit("wider");
    expect(exitCodeOf(await check({ head: "HEAD" }))).toBe(2);

    // A policy that got smaller on the base meanwhile is not part of this change.
    await repo.git("checkout", "-q", "main");
    await repo.write("relic.toml", BASE.replace('["A"]', '["B"]'));
    await repo.commit("other");
    const result = await check({ head: "change" });
    expect(result.widenings.map(({ kind }) => kind)).toEqual(["command_added"]);
  });

  test("finds a new file that is not committed, and Relic.toml", async () => {
    await repo.write("apps/web/Relic.toml", 'project_id = "p"\n');
    const { widenings } = await checkPolicy({ base: "main" }, repo.dir);
    expect(widenings).toMatchObject([{ kind: "policy_removed", file: "apps/web/Relic.toml" }]);
  });

  test("fails with a next step when the base is missing", async () => {
    await expect(checkPolicy({ base: "origin/main" }, repo.dir)).rejects.toThrow("fetch-depth: 0");
    await expect(checkPolicy({ base: "--all" }, repo.dir)).rejects.toThrow("can't find");
    await expect(checkPolicy({}, repo.dir, { ...reviews([]), env: {} })).rejects.toThrow("--base");
  });

  test("accepts only the last review of a required person, of the newest commit", async () => {
    await repo.write("relic.toml", `${BASE}\n${ENTRY("start")}`);
    const approved = async (...list: object[]) =>
      (await checkPolicy({ base: "main", reviewer: ["@Can,teammate"] }, repo.dir, reviews(list)))
        .approvedBy;
    expect(await approved(review("can", "APPROVED"))).toBe("Can");
    expect(await approved(review("teammate", "APPROVED"), review("teammate", "COMMENTED"))).toBe(
      "teammate",
    );
    expect(await approved()).toBeNull();
    expect(await approved(review("stranger", "APPROVED"))).toBeNull();
    expect(await approved(review("can", "APPROVED", "old"))).toBeNull();
    expect(await approved(review("can", "APPROVED"), review("can", "DISMISSED"))).toBeNull();
    expect(
      await approved(review("can", "APPROVED"), review("can", "CHANGES_REQUESTED")),
    ).toBeNull();
  });

  test("reads every page of reviews", async () => {
    await repo.write("relic.toml", `${BASE}\n${ENTRY("start")}`);
    const many = Array.from({ length: 100 }, () => review("stranger", "COMMENTED"));
    const deps = reviews([]);
    const fetch = async (url: string | URL | Request) =>
      Response.json(String(url).endsWith("page=1") ? many : [review("can", "APPROVED")]);
    const result = await checkPolicy({ base: "main", reviewer: ["can"] }, repo.dir, {
      ...deps,
      fetch,
    });
    expect(exitCodeOf(result)).toBe(0);
  });

  test("asks GitHub only when the policy is wider, and refuses a team", async () => {
    const fetch = async () => {
      throw new Error("no request expected");
    };
    const deps = { ...reviews([]), fetch };
    const options = { base: "main", reviewer: ["can"] };
    expect(exitCodeOf(await checkPolicy(options, repo.dir, deps))).toBe(0);
    await expect(
      checkPolicy({ base: "main", reviewer: ["heycupola/security"] }, repo.dir, deps),
    ).rejects.toThrow("code owners");
  });

  test("a file name can't add a workflow command", () => {
    const [line] = annotations({
      widenings: [
        {
          kind: "policy_removed",
          file: "a\n::error::x/relic.toml",
          line: 1,
          entry: null,
          message: "m",
        },
      ],
      invalid: [],
      reviewers: [],
      approvedBy: null,
    });
    expect(line).toStartWith("::warning file=a%0A%3A%3Aerror%3A%3Ax/relic.toml,line=1,");
    expect(line).not.toContain("\n");
    const table = renderPolicyCheck({
      widenings: [
        {
          kind: "policy_removed",
          file: "::stop-commands::x/relic.toml",
          line: 1,
          entry: null,
          message: "m",
        },
      ],
      invalid: [],
      reviewers: [],
      approvedBy: null,
    });
    expect(table[1]).toStartWith("./::stop-commands::");
  });
});
