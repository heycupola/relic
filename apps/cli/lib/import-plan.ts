import {
  isValidScope,
  type SecretScope,
  type SecretValueType,
  validateBulkImportJson,
} from "@repo/bulk-import";
import pc from "picocolors";
import type { BulkSecretInput, BulkUpdateResult } from "./api";
import type { SkippedEntry, SourceResult } from "./import-sources";
import * as ui from "./ui";

export const IMPORT_BATCH_SIZE = 100;

export type ConflictMode = "overwrite" | "skip";

export interface ExistingSecret {
  id: string;
  key: string;
  scope: SecretScope;
  valueType: SecretValueType;
  value?: string;
}

export interface PlannedSecret {
  key: string;
  value: string;
  valueType: SecretValueType;
  scope: SecretScope;
  existingId?: string;
}

export interface InvalidEntry {
  label: string;
  message: string;
}

export interface ImportPlan {
  create: PlannedSecret[];
  overwrite: PlannedSecret[];
  unchanged: PlannedSecret[];
  skipped: SkippedEntry[];
  invalid: InvalidEntry[];
}

function entryLabel(item: unknown, index: number): string {
  if (typeof item === "object" && item !== null && "key" in item && typeof item.key === "string") {
    return item.key || `entry #${index + 1}`;
  }
  return `entry #${index + 1}`;
}

function explicitScopes(items: unknown[]): Map<string, SecretScope> {
  const scopes = new Map<string, SecretScope>();
  for (const item of items) {
    if (typeof item !== "object" || item === null) continue;
    const { key, scope } = item as { key?: unknown; scope?: unknown };
    if (typeof key === "string" && isValidScope(scope) && !scopes.has(key)) {
      scopes.set(key, scope);
    }
  }
  return scopes;
}

export function buildImportPlan(
  source: Pick<SourceResult, "items" | "lines" | "skipped" | "invalidLines">,
  existing: ExistingSecret[],
  defaultScope?: SecretScope,
): ImportPlan {
  const plan: ImportPlan = {
    create: [],
    overwrite: [],
    unchanged: [],
    skipped: [...source.skipped],
    invalid: [],
  };
  const invalid: Array<InvalidEntry & { line?: number }> = source.invalidLines.map((l) => ({
    line: l.line,
    label: `line ${l.line}`,
    message: l.message,
  }));

  const validation = source.items.length > 0 ? validateBulkImportJson(source.items) : null;
  for (const error of validation?.errors ?? []) {
    // A dotenv entry is named by its line, never by its text, like a line that is no entry.
    const line = error.index === undefined ? undefined : source.lines?.[error.index];
    const label =
      line !== undefined
        ? `line ${line}`
        : error.index !== undefined
          ? entryLabel(source.items[error.index], error.index)
          : "input";
    const message = error.message.startsWith("Duplicate key")
      ? "Duplicate key (first occurrence kept)"
      : error.message;
    invalid.push({ line, label, message });
  }
  // A dotenv source lists what it does not import in the order of the file.
  if (source.lines) invalid.sort((a, b) => (a.line ?? 0) - (b.line ?? 0));
  plan.invalid = invalid.map(({ label, message }) => ({ label, message }));
  if (!validation) return plan;

  const scopes = explicitScopes(source.items);
  const existingByKey = new Map(existing.map((s) => [s.key, s]));

  for (const secret of validation.secrets) {
    const current = existingByKey.get(secret.key);
    const planned: PlannedSecret = {
      key: secret.key,
      value: String(secret.value),
      valueType: secret.type,
      scope: scopes.get(secret.key) ?? defaultScope ?? current?.scope ?? "shared",
      existingId: current?.id,
    };

    if (!current) {
      plan.create.push(planned);
    } else if (
      current.value === planned.value &&
      current.scope === planned.scope &&
      current.valueType === planned.valueType
    ) {
      plan.unchanged.push(planned);
    } else {
      plan.overwrite.push(planned);
    }
  }

  return plan;
}

export type ImportDecision =
  | { action: "proceed"; mode: ConflictMode }
  | { action: "nothing" }
  | { action: "prompt-conflicts" }
  | { action: "prompt-confirm" }
  | { action: "error"; message: string };

export function decideImport(
  plan: ImportPlan,
  options: { overwrite?: boolean; skipExisting?: boolean; yes?: boolean; interactive: boolean },
): ImportDecision {
  if (options.overwrite && options.skipExisting) {
    return { action: "error", message: "Use either --overwrite or --skip-existing, not both." };
  }

  const explicitMode: ConflictMode | undefined = options.overwrite
    ? "overwrite"
    : options.skipExisting
      ? "skip"
      : undefined;
  const hasConflicts = plan.overwrite.length > 0;

  if (plan.create.length === 0 && (!hasConflicts || explicitMode === "skip")) {
    return { action: "nothing" };
  }

  if (hasConflicts && !explicitMode) {
    if (!options.interactive) {
      return {
        action: "error",
        message: `${ui.plural(plan.overwrite.length, "secret already exists with a different value", "secrets already exist with different values")}. Re-run with --overwrite or --skip-existing.`,
      };
    }
    return { action: "prompt-conflicts" };
  }

  if (!explicitMode && !options.yes && options.interactive) {
    return { action: "prompt-confirm" };
  }

  return { action: "proceed", mode: explicitMode ?? "skip" };
}

export function selectWrites(plan: ImportPlan, mode: ConflictMode): PlannedSecret[] {
  return mode === "overwrite" ? [...plan.create, ...plan.overwrite] : [...plan.create];
}

/** Whether the source has an entry that is not in Relic after the import. */
export function hasUnimportedEntries(plan: ImportPlan, mode: ConflictMode): boolean {
  return (
    plan.invalid.length > 0 ||
    plan.skipped.length > 0 ||
    (mode === "skip" && plan.overwrite.length > 0)
  );
}

/** Every entry of the source is in Relic, and there is at least one. */
export function canDeleteSource(plan: ImportPlan, mode: ConflictMode): boolean {
  const stored = selectWrites(plan, mode).length + plan.unchanged.length;
  return stored > 0 && !hasUnimportedEntries(plan, mode);
}

export interface ImportJson {
  status: "planned" | "imported";
  projectId: string;
  environment: string;
  folder: string | null;
  created: string[];
  updated: string[];
  unchanged: string[];
  skipped: string[];
  conflicts: string[];
  invalid: Array<{ key: string; reason: string }>;
  warnings: string[];
  sourceDeleted?: boolean;
}

/** The `--json` document of a plan or a finished import. Names only, never values. */
export function toImportJson(
  plan: ImportPlan,
  context: Pick<ImportJson, "status" | "projectId" | "environment" | "folder" | "warnings"> & {
    mode?: ConflictMode;
    sourceDeleted?: boolean;
  },
): ImportJson {
  const names = (entries: Array<{ key: string }>) => entries.map((entry) => entry.key);
  const different = names(plan.overwrite);
  const { mode, sourceDeleted } = context;
  return {
    status: context.status,
    projectId: context.projectId,
    environment: context.environment,
    folder: context.folder,
    created: names(plan.create),
    updated: mode === "overwrite" ? different : [],
    unchanged: names(plan.unchanged),
    skipped: [...(mode === "skip" ? different : []), ...names(plan.skipped)],
    conflicts: mode === undefined ? different : [],
    invalid: plan.invalid.map(({ label, message }) => ({ key: label, reason: message })),
    warnings: context.warnings,
    ...(sourceDeleted === undefined ? {} : { sourceDeleted }),
  };
}

export class ImportBatchError extends Error {
  override cause?: unknown;

  constructor(
    public readonly written: number,
    public readonly total: number,
    cause: unknown,
  ) {
    super(written > 0 ? `Import stopped after ${written} of ${total} secrets` : "Import failed");
    this.name = "ImportBatchError";
    this.cause = cause;
  }
}

export interface ApplyImportContext {
  environmentId: string;
  folderId?: string;
  encrypt: (value: string) => Promise<string>;
  updateSecretBulk: (args: {
    environmentId: string;
    folderId?: string;
    secrets: BulkSecretInput[];
    mode?: "skip" | "overwrite";
  }) => Promise<BulkUpdateResult>;
  batchSize?: number;
  onProgress?: (written: number, total: number) => void;
}

export async function applyImportPlan(
  writes: PlannedSecret[],
  ctx: ApplyImportContext,
): Promise<{ created: number; updated: number }> {
  const batchSize = ctx.batchSize ?? IMPORT_BATCH_SIZE;
  let created = 0;
  let updated = 0;
  let written = 0;

  for (let start = 0; start < writes.length; start += batchSize) {
    const batch = writes.slice(start, start + batchSize);

    try {
      const secrets = await Promise.all(
        batch.map(async (s) => ({
          secretId: s.existingId,
          key: s.key,
          encryptedValue: await ctx.encrypt(s.value),
          valueType: s.valueType,
          scope: s.scope,
        })),
      );

      // NOTE: "overwrite" makes backend failures (e.g. the environment limit) throw instead of
      // silently skipping; skip-existing is already enforced by filtering the writes
      const result = await ctx.updateSecretBulk({
        environmentId: ctx.environmentId,
        folderId: ctx.folderId,
        secrets,
        mode: "overwrite",
      });
      created += result.createdCount;
      updated += result.updatedCount;
    } catch (error) {
      throw new ImportBatchError(written, writes.length, error);
    }

    written += batch.length;
    ctx.onProgress?.(written, writes.length);
  }

  return { created, updated };
}

const CONFLICT_LABELS: Record<ConflictMode, string> = { overwrite: "overwrite", skip: "keep" };

/** Every entry in one table, then one line that counts them. Names only, never values. */
export function renderImportPlan(
  plan: ImportPlan,
  context: { source: string; destination: string; mode?: ConflictMode },
  to: ui.Printer = ui.out,
): void {
  const conflict = context.mode ? CONFLICT_LABELS[context.mode] : "different";
  const rows = [
    ...plan.create.map((s) => [s.key, "new", s.scope, ""]),
    ...plan.overwrite.map((s) => [s.key, conflict, s.scope, ""]),
    ...plan.unchanged.map((s) => [s.key, "unchanged", s.scope, ""]),
    ...plan.skipped.map((s) => [s.key, "skipped", "", s.reason]),
    ...plan.invalid.map((s) => [s.label, "invalid", "", s.message]),
  ];
  if (rows.length === 0) {
    to.note(`No secrets in "${context.source}"`);
    return;
  }

  const columns: ui.Column[] = [
    { header: "NAME" },
    { header: "CHANGE" },
    { header: "SCOPE", style: pc.dim },
  ];
  if (rows.some((row) => row[3])) columns.push({ header: "NOTE", style: pc.dim });
  to.table(columns, rows);
  to.blank();

  const conflicts: Record<string, string> = {
    overwrite: "to overwrite",
    keep: "kept as is",
    different: "with a different value",
  };
  const counts = [
    [plan.create.length, "new"],
    [plan.overwrite.length, conflicts[conflict]],
    [plan.unchanged.length, "unchanged"],
    [plan.skipped.length, "skipped"],
    [plan.invalid.length, "invalid"],
  ] as const;
  const summary = counts
    .filter(([count]) => count > 0)
    .map(([count, label]) => `${count} ${label}`);
  to.hint(`${summary.join(" · ")}, from ${context.source} to ${context.destination}`);
}
