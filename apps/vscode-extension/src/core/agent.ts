import { findEnvReferences, type ScanLanguage } from "./scanner";

export function keyCheckForAgentAt(
  text: string,
  language: ScanLanguage,
  start: number,
  end = start,
): string | undefined {
  const reference = findEnvReferences(text, language, { staticReadsOnly: true }).find((ref) =>
    start === end ? ref.start <= start && start <= ref.end : ref.start === start && ref.end === end,
  );
  if (!reference) return;

  const input = JSON.stringify({ keys: [reference.name] });
  return `Call only the connected Relic MCP server's \`check-keys\` tool with \`${input}\`. Use the server's configured target, not the editor's environment. Report missing names only. Do not access .env files, run commands, or retrieve or reveal values.`;
}
