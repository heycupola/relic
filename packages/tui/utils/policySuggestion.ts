/** A smaller agent policy, as the CLI found it and as the CLI and the terminal UI show it. */

export const SUGGESTION_DAYS = 30;

/** Why an entry has no suggestion, or none about its keys. */
export type KeptReason = "changed" | "few_requests" | "in_use";

export interface EntryReport {
  /** Position in relic.toml, from 1. */
  entry: number;
  environment: string;
  /** Requests that belong to this entry without doubt. */
  requests: number;
  /** Requests that can belong to this entry or to another one. They count as use. */
  uncertain: number;
  /** Nobody asked for the entry, although agents asked for others. */
  unused: boolean;
  /** Keys that no request named, as written in the file. */
  unusedKeys: string[];
  /** The profile that gives the keys. Other commands can use it, so the diff leaves it alone. */
  profile: string | null;
  reason: KeptReason | null;
}

export function hasSuggestion(entry: EntryReport): boolean {
  return entry.unused || entry.unusedKeys.length > 0;
}

export function suggestionText(entry: EntryReport): string {
  if (entry.unused) return "remove the entry";
  if (entry.unusedKeys.length > 0) {
    const keys = entry.unusedKeys.join(", ");
    return entry.profile ? `not needed: ${keys} (profile ${entry.profile})` : `remove ${keys}`;
  }
  if (entry.reason === "changed") return `none, changed in the last ${SUGGESTION_DAYS} days`;
  if (entry.reason === "few_requests") return "none, too few requests";
  return "none";
}

/** "12", or "12 (+3?)" when three more can belong to another entry. */
export function requestCount({ requests, uncertain }: EntryReport): string {
  return uncertain > 0 ? `${requests} (+${uncertain}?)` : String(requests);
}

export type PolicySuggestionResult =
  | { entries: EntryReport[] }
  /** Why there is nothing to show, for example because relic.toml has no policy. */
  | { problem: string };

export type PolicySuggestionLoader = (projectId: string) => Promise<PolicySuggestionResult>;

let loader: PolicySuggestionLoader | null = null;

/** The CLI reads relic.toml and its history in Git, and gives the terminal UI the result. */
export function setPolicySuggestionLoader(next: PolicySuggestionLoader | null): void {
  loader = next;
}

/** Null when the terminal UI was started without the CLI. */
export function getPolicySuggestionLoader(): PolicySuggestionLoader | null {
  return loader;
}
