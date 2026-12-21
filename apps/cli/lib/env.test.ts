import { describe, expect, test } from "bun:test";
import { minimalEnv } from "./env";

describe("minimalEnv", () => {
  test("keeps only the runner's default variables on Unix", () => {
    expect(
      minimalEnv(
        {
          PATH: "/bin",
          HOME: "/home/dev",
          TERM: "xterm",
          DATABASE_URL: "postgresql://secret",
          RELIC_PASSWORD: "secret",
          RANDOM: "drop",
        },
        "linux",
      ),
    ).toEqual({ PATH: "/bin", HOME: "/home/dev", TERM: "xterm" });
  });

  test("matches Windows variables case-insensitively", () => {
    expect(
      minimalEnv(
        {
          Path: "C:\\Windows",
          SystemRoot: "C:\\Windows",
          UNRELATED: "drop",
          SECRET: "drop",
        },
        "win32",
      ),
    ).toEqual({ Path: "C:\\Windows", SystemRoot: "C:\\Windows" });
  });
});
