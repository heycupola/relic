import type { SecretSource } from "../guard/patterns";
import type { ValuesResult } from "../guard/values";

export type ScanValues =
  | { status: "loaded"; environments: string[]; patterns: number; warnings: string[] }
  | { status: "skipped"; reason: string };

export interface RotateNowHint extends SecretSource {
  hint: string;
}

export function summarizeValues(result: ValuesResult): ScanValues {
  if (result.status === "loaded") {
    return {
      status: "loaded",
      environments: result.environments,
      patterns: result.patterns.values.length,
      warnings: result.warnings,
    };
  }
  if (result.status === "skipped") return result;
  return { status: "skipped", reason: "value matching disabled" };
}

export function rotateNowHint(secret: SecretSource): string {
  const env = secret.environment ? ` -e ${secret.environment}` : "";
  return `Rotate now: ${secret.key} was exposed. Rotate it, then run \`relic rotation status${env}\` to check its age.`;
}

export function buildRotateNowHints(secrets: SecretSource[]): RotateNowHint[] {
  const hints = new Map<string, RotateNowHint>();
  for (const secret of secrets) {
    const id = `${secret.environment}\0${secret.key}`;
    if (hints.has(id)) continue;
    hints.set(id, { ...secret, hint: rotateNowHint(secret) });
  }
  return [...hints.values()];
}

export function plural(count: number, word: string): string {
  return `${count} ${word}${count === 1 ? "" : "s"}`;
}
