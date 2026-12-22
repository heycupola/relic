import { describe, expect, test } from "bun:test";
import { detectInstallMethod, installMethodIndex } from "./install-method";

const METHODS = [
  { name: "curl" },
  { name: "brew" },
  { name: "npm" },
  { name: "bun" },
  { name: "PowerShell" },
];

describe("install method detection", () => {
  test("picks PowerShell on Windows, Homebrew on macOS, and curl otherwise", () => {
    expect(detectInstallMethod({ platform: "Win32", userAgent: "Windows NT 10.0" })).toBe(
      "powershell",
    );
    expect(detectInstallMethod({ platform: "MacIntel", userAgent: "Macintosh" })).toBe("brew");
    expect(detectInstallMethod({ platform: "Linux x86_64", userAgent: "X11; Linux" })).toBe("curl");
    expect(detectInstallMethod({ userAgent: "Something unknown" })).toBe("curl");
    expect(detectInstallMethod({ platform: "MacIntel", userAgent: "iPhone" })).toBe("curl");
  });

  test("maps the detected method onto the existing tab order", () => {
    expect(installMethodIndex(METHODS, "powershell")).toBe(4);
    expect(installMethodIndex(METHODS, "brew")).toBe(1);
    expect(installMethodIndex(METHODS, "curl")).toBe(0);
  });
});
