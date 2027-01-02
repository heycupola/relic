import { describe, expect, test } from "bun:test";
import { confirmPresence, type PresenceDeps } from "./presence";

function setup(codes: (number | null)[], overrides: Partial<PresenceDeps> = {}) {
  const runs: string[][] = [];
  const deps: PresenceDeps = {
    platform: "linux",
    uid: () => 1000,
    findSu: () => "/usr/bin/su",
    read: (command) => (command.endsWith("/id") ? "ada\n" : "ada P 2026-12-31 0 99999 7 -1\n"),
    run: (command, args) => {
      runs.push([command, ...args]);
      return codes.length > 0 ? codes.shift()! : 1;
    },
    say: () => {},
    ...overrides,
  };
  return { deps, runs };
}

describe("confirmPresence", () => {
  test("has su check the password of this user", () => {
    const { deps, runs } = setup([0]);
    expect(confirmPresence(deps)).toBe("confirmed");
    expect(runs).toEqual([["/usr/bin/su", "-s", "/bin/sh", "ada", "-c", "exit 0"]]);

    const mac = setup([0], { platform: "darwin" });
    expect(confirmPresence(mac.deps)).toBe("confirmed");
    expect(mac.runs).toEqual([["/usr/bin/su", "ada", "-c", "exit 0"]]);
  });

  test("gives three tries, and stops at a signal", () => {
    const late = setup([1, 1, 0]);
    expect(confirmPresence(late.deps)).toBe("confirmed");
    const wrong = setup([1, 1, 1, 0]);
    expect(confirmPresence(wrong.deps)).toBe("refused");
    expect(wrong.runs).toHaveLength(3);
    const stopped = setup([null, 0]);
    expect(confirmPresence(stopped.deps)).toBe("refused");
    expect(stopped.runs).toHaveLength(1);
  });

  test("asks nothing where there is no password to check", () => {
    const cases: Partial<PresenceDeps>[] = [
      { platform: "win32" },
      { uid: () => 0 },
      { findSu: () => null },
      ...["L", "LK", "NP"].map((state) => ({
        read: (command: string) => (command.endsWith("/id") ? "ada" : `ada ${state} 2026-12-31`),
      })),
    ];
    for (const overrides of cases) {
      const { deps, runs } = setup([0], overrides);
      expect(confirmPresence(deps)).toBe("unavailable");
      expect(runs).toEqual([]);
    }
  });

  test("asks when the state of the password is unknown", () => {
    const { deps, runs } = setup([1, 1, 1], {
      read: (command) => (command.endsWith("/id") ? "ada" : null),
    });
    expect(confirmPresence(deps)).toBe("refused");
    expect(runs).toHaveLength(3);
  });
});
