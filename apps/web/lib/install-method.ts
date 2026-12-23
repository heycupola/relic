export const INSTALL_METHOD_IDS = ["curl", "brew", "npm", "bun", "powershell"] as const;
export type InstallMethodId = (typeof INSTALL_METHOD_IDS)[number];

/** iPhones name Mac OS in their user agent too, but cannot run the Mac app. */
export function isMac(userAgent: string): boolean {
  return /Macintosh/i.test(userAgent) && !/iPhone|iPad|iPod/i.test(userAgent);
}

export function detectInstallMethod(input: {
  userAgent?: string;
  platform?: string;
  uaPlatform?: string;
}): InstallMethodId {
  const platform = `${input.uaPlatform ?? ""} ${input.platform ?? ""}`.toLowerCase();
  const ua = (input.userAgent ?? "").toLowerCase();
  const haystack = `${platform} ${ua}`;

  if (haystack.includes("win")) return "powershell";
  if (/(iphone|ipad|ipod)/.test(haystack)) return "curl";
  if (haystack.includes("mac")) return "brew";
  return "curl";
}

export function installMethodIndex(
  methods: readonly { name: string }[],
  id: InstallMethodId,
): number {
  const aliases: Record<InstallMethodId, string[]> = {
    curl: ["curl"],
    brew: ["brew", "homebrew"],
    npm: ["npm"],
    bun: ["bun"],
    powershell: ["powershell"],
  };
  const names = aliases[id];
  const index = methods.findIndex((method) => names.includes(method.name.toLowerCase()));
  return index >= 0 ? index : 0;
}
