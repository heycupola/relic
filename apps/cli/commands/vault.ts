import { fstatSync } from "node:fs";
import * as p from "@clack/prompts";
import { PasswordPromptCancelledError } from "@repo/auth";
import { trackEvent } from "@repo/logger";
import type { Command } from "commander";
import pc from "picocolors";
import { getApi, type ProtectedApi } from "../lib/api";
import {
  hasActiveSession,
  NOT_LOGGED_IN_MESSAGE,
  PROJECT_ID_REQUIRED_MESSAGE,
  parseConvexError,
  resolveProjectIdWithConfig,
} from "../lib/cli";
import { type ConfigResult, findConfig } from "../lib/config";
import {
  assertDesktopAllowed,
  type ConsentAction,
  DesktopConsentError,
  type DesktopFlags,
  desktopMode,
  guardedMode,
  isCi,
  needsTerminalMessage,
  readTicket,
  requestDesktopConsent,
} from "../lib/desktop-consent";
import { type Failure, serverRefusal, sharedFailure } from "../lib/failure";
import { type JsonErrorCode, type JsonErrorDetails, printJson, printJsonError } from "../lib/json";
import { ProfileError, resolveProfile } from "../lib/profiles";
import { stdinChunks } from "../lib/stdin";
import { exitWithTelemetry } from "../lib/telemetry";
import * as ui from "../lib/ui";
import {
  assessVaultItem,
  buildVaultHealthReport,
  DEFAULT_HEALTH_WITHIN_DAYS,
  MAX_HEALTH_WITHIN_DAYS,
  type VaultHealthItem,
  type VaultHealthReport,
} from "../lib/vault-health";
import {
  DEFAULT_PASSWORD_LENGTH,
  DEVELOPMENT_ENVIRONMENTS,
  describeLinkTarget,
  EXPIRES_AT_FIELD,
  generatePassword,
  getVaultFieldSpec,
  isDevelopmentEnvironment,
  isVaultFieldName,
  isVaultKind,
  isVaultReference,
  MAX_PASSWORD_LENGTH,
  MAX_VAULT_INPUT_BYTES,
  MIN_PASSWORD_LENGTH,
  mergeVaultInput,
  parseVaultDraftText,
  parseVaultInput,
  parseVaultInputText,
  parseVaultLink,
  parseVaultMergeText,
  parseVaultTimestamp,
  sameLinkDestination,
  supportsExpiry,
  VAULT_KIND_SPECS,
  VAULT_KINDS,
  type VaultDraft,
  type VaultInput,
  VaultItemNotFoundError,
  type VaultKind,
  type VaultLink,
  VaultValidationError,
} from "../lib/vault-model";
import type { VaultRecord } from "../lib/vault-store";

const ITEM_CHANGED_MESSAGE = "Item changed elsewhere. Reload your vault and try again.";

export interface VaultStore {
  listVaultItems(): Promise<VaultRecord[]>;
  getVaultItem(id: string): Promise<VaultRecord>;
  createVaultItem(input: VaultInput): Promise<VaultRecord>;
  updateVaultItem(item: VaultRecord): Promise<VaultRecord>;
  removeVaultItem(item: VaultRecord): Promise<void>;
}

export type VaultApi = Pick<
  ProtectedApi,
  "getProject" | "getProjectEnvironments" | "listSecretNames"
>;

export interface VaultTerminal {
  /** stdin and the prompt stream (stderr) are both terminals. */
  readonly interactive: boolean;
  readonly stdinIsTTY: boolean;
  readonly stdoutIsTTY: boolean;
  /** stdout goes to another process, not to a terminal or a file. */
  readonly stdoutIsPipe: boolean;
  readStdin(maxBytes: number): Promise<string>;
  confirm(message: string): Promise<boolean>;
  select(message: string, options: { value: string; label: string }[]): Promise<string>;
  text(message: string, optional: boolean): Promise<string | undefined>;
  secret(message: string, optional: boolean): Promise<string | undefined>;
  note(message: string): void;
  /** Writes a revealed value to stdout, never to logs. */
  reveal(value: string): void;
}

export interface VaultDeps {
  store(): Promise<VaultStore>;
  api(): VaultApi;
  hasSession(): Promise<boolean>;
  resolveProjectId(project?: string): Promise<string | null>;
  findConfig(): Promise<ConfigResult | null>;
  terminal: VaultTerminal;
  readTicket(): Promise<string>;
  requestConsent: typeof requestDesktopConsent;
  env: Record<string, string | undefined>;
}

export class VaultCommandError extends Error {
  constructor(
    message: string,
    readonly code: JsonErrorCode = "failed",
    readonly details: JsonErrorDetails = {},
  ) {
    super(message);
  }
}

export class VaultCancelledError extends Error {
  constructor() {
    super("Cancelled");
  }
}

/** `vault health --fail-on-expired` found overdue items after printing its report. */
export class VaultExpiredError extends VaultCommandError {
  constructor(readonly overdue: number) {
    super(`${overdue} vault item${overdue !== 1 ? "s are" : " is"} overdue.`);
  }
}

export interface VaultSummary {
  id: string;
  name: string;
  kind: VaultKind;
  revision: number;
  updatedAt: number;
  linkCount: number;
}

export function toVaultSummary(item: VaultRecord): VaultSummary {
  return {
    id: item.id,
    name: item.name,
    kind: item.kind,
    revision: item.revision,
    updatedAt: item.updatedAt,
    linkCount: item.links.length,
  };
}

function presentFieldNames(item: VaultInput): string[] {
  return VAULT_KIND_SPECS[item.kind].fields
    .map((spec) => spec.name)
    .filter((name) => Object.hasOwn(item.fields, name));
}

async function requireSession(deps: VaultDeps): Promise<void> {
  if (deps.env.RELIC_SERVICE_TOKEN || deps.env.RELIC_API_KEY) {
    throw new VaultCommandError(
      "Unset RELIC_SERVICE_TOKEN and RELIC_API_KEY to use your own vault.",
      "invalid_option",
    );
  }
  if (!(await deps.hasSession()))
    throw new VaultCommandError(NOT_LOGGED_IN_MESSAGE, "not_logged_in");
}

function requireReference(id: string): void {
  if (!isVaultReference(id))
    throw new VaultCommandError(
      "Not a vault item ID. Run `relic vault list` to see the IDs.",
      "invalid_option",
    );
}

function requireInteractive(deps: VaultDeps, message: string): void {
  if (!deps.terminal.interactive) throw new VaultCommandError(message, "invalid_option");
}

function parseKindOption(kind?: string): VaultKind | undefined {
  if (kind === undefined) return undefined;
  if (!isVaultKind(kind)) {
    throw new VaultCommandError(
      `--kind must be one of: ${VAULT_KINDS.join(", ")}.`,
      "invalid_option",
    );
  }
  return kind;
}

export function parseLengthOption(length?: string): number {
  if (length === undefined) return DEFAULT_PASSWORD_LENGTH;
  const value = /^\d+$/.test(length) ? Number(length) : Number.NaN;
  if (!Number.isInteger(value) || value < MIN_PASSWORD_LENGTH || value > MAX_PASSWORD_LENGTH) {
    throw new VaultCommandError(
      `--length must be a whole number between ${MIN_PASSWORD_LENGTH} and ${MAX_PASSWORD_LENGTH}.`,
      "invalid_option",
    );
  }
  return value;
}

function parseRevisionOption(revision?: string): number | undefined {
  if (revision === undefined) return undefined;
  const value = /^\d+$/.test(revision) ? Number(revision) : Number.NaN;
  if (!Number.isSafeInteger(value) || value < 1) {
    throw new VaultCommandError(
      "--if-revision must be a whole number of 1 or more.",
      "invalid_option",
    );
  }
  return value;
}

function generatedField(kind: VaultKind): string {
  const field = VAULT_KIND_SPECS[kind].generate;
  if (!field) {
    throw new VaultCommandError(`--generate is not supported for ${kind} items.`, "invalid_option");
  }
  return field;
}

function assertNotProvided(fields: Record<string, unknown>, field: string): void {
  if (Object.hasOwn(fields, field)) {
    throw new VaultCommandError(
      `--generate conflicts with the provided \`${field}\` field.`,
      "invalid_option",
    );
  }
}

function applyGenerated(input: VaultDraft, length: number): VaultDraft {
  const field = generatedField(input.kind);
  assertNotProvided(input.fields, field);
  return { ...input, fields: { ...input.fields, [field]: generatePassword(length) } };
}

async function readPipedText(deps: VaultDeps, keys: string): Promise<string> {
  if (deps.terminal.stdinIsTTY) {
    throw new VaultCommandError(`--stdin expects piped JSON: {${keys}}.`, "invalid_option");
  }
  return deps.terminal.readStdin(MAX_VAULT_INPUT_BYTES);
}

/** With `generate`, the caller fills in the generated field and then validates. */
async function readStdinInput(deps: VaultDeps, generate?: boolean): Promise<VaultDraft> {
  const text = await readPipedText(deps, '"kind", "name", "fields"');
  return generate ? parseVaultDraftText(text) : parseVaultInputText(text);
}

async function promptFields(
  kind: VaultKind,
  skip: string | undefined,
  deps: VaultDeps,
  keepExisting: boolean,
): Promise<Record<string, string>> {
  const fields: Record<string, string> = {};
  for (const spec of VAULT_KIND_SPECS[kind].fields) {
    // Expiry has its own command, so prompts stay focused on credential values.
    if (spec.name === skip || spec.multiline || spec.name === EXPIRES_AT_FIELD) continue;
    const optional = keepExisting || !spec.required;
    const hint = keepExisting ? " (leave empty to keep)" : spec.required ? "" : " (optional)";
    const message = `${spec.label}${hint}`;
    const value = spec.secret
      ? await deps.terminal.secret(message, optional)
      : await deps.terminal.text(message, optional);
    if (value) fields[spec.name] = value;
  }
  return fields;
}

async function promptNewInput(
  kindOption: VaultKind | undefined,
  generate: boolean,
  deps: VaultDeps,
): Promise<VaultInput> {
  const kind =
    kindOption ??
    ((await deps.terminal.select(
      "Kind",
      VAULT_KINDS.map((value) => ({ value, label: VAULT_KIND_SPECS[value].label })),
    )) as VaultKind);
  if (!isVaultKind(kind)) throw new VaultCommandError("Unknown kind.", "invalid_option");

  const skip = generate ? generatedField(kind) : undefined;
  const multiline = VAULT_KIND_SPECS[kind].fields.filter((spec) => spec.multiline && spec.required);
  if (multiline.length > 0) {
    throw new VaultCommandError(
      `${VAULT_KIND_SPECS[kind].label} items have multiline fields. Use \`relic vault add --stdin\`.`,
      "invalid_option",
    );
  }

  const name = (await deps.terminal.text("Name", false)) ?? "";
  const fields = await promptFields(kind, skip, deps, false);
  return { kind, name, fields };
}

export interface VaultListOptions {
  json?: boolean;
  withExpiry?: boolean;
}

export async function vaultList(options: VaultListOptions, deps: VaultDeps): Promise<void> {
  await requireSession(deps);
  const items = await (await deps.store()).listVaultItems();
  const now = Date.now();
  // Clients can request health metadata without unlocking the vault a second time.
  // The default list and its JSON format stay unchanged.
  const summaries = items.map((item) => {
    const summary = toVaultSummary(item);
    if (!options.withExpiry) return summary;
    const { expiresAt, certificateUnreadable } = assessVaultItem(
      item,
      now,
      DEFAULT_HEALTH_WITHIN_DAYS,
    );
    return { ...summary, expiresAt, certificateUnreadable };
  });

  if (options.json) {
    printJson(summaries);
    return;
  }
  renderVaultList(summaries);
}

type VaultListRow = VaultSummary & { expiresAt?: string | null; certificateUnreadable?: boolean };

export function renderVaultList(items: VaultListRow[], to: ui.Printer = ui.out): void {
  if (items.length === 0) {
    to.note("No vault items. Add one with `relic vault add`.");
    return;
  }
  printTable(
    [
      { header: "NAME" },
      { header: "KIND", style: pc.dim },
      { header: "LINKS", align: "right" },
      { header: "EXPIRES" },
      { header: "ID", style: pc.dim },
      { header: "NOTE" },
    ],
    items.map((item) => [
      item.name,
      item.kind,
      item.linkCount ? String(item.linkCount) : "",
      item.expiresAt ?? "",
      item.id,
      item.certificateUnreadable ? "check certificate" : "",
    ]),
    to,
  );
}

/** A table without the columns that are empty in every row. */
function printTable(columns: ui.Column[], rows: string[][], to: ui.Printer): void {
  const used = columns.map((_, index) => rows.some((row) => row[index]));
  to.table(
    columns.filter((_, index) => used[index]),
    rows.map((row) => row.filter((_, index) => used[index])),
  );
}

export interface VaultAddOptions {
  stdin?: boolean;
  kind?: string;
  generate?: boolean;
  length?: string;
  json?: boolean;
}

function printUnchanged(item: VaultRecord, json?: boolean): void {
  if (json) printJson(toVaultSummary(item));
  else ui.out.note("No changes");
}

function printReceipt(verb: string, item: VaultRecord, json?: boolean): void {
  if (json) {
    printJson(toVaultSummary(item));
    return;
  }
  ui.out.ok(`${verb} "${item.name}" (${item.id})`);
}

export async function vaultAdd(options: VaultAddOptions, deps: VaultDeps): Promise<void> {
  const kind = parseKindOption(options.kind);
  const length = parseLengthOption(options.length);
  await requireSession(deps);

  let input: VaultDraft;
  if (options.stdin) {
    input = await readStdinInput(deps, options.generate);
    if (kind && input.kind !== kind) {
      throw new VaultCommandError("--kind does not match the kind in the input.", "invalid_option");
    }
  } else {
    requireInteractive(deps, "Use `relic vault add --stdin` in non-interactive shells.");
    input = await promptNewInput(kind, !!options.generate, deps);
  }
  if (options.generate) input = applyGenerated(input, length);

  const record = await (await deps.store()).createVaultItem(parseVaultInput(input));
  printReceipt("Added", record, options.json);
}

export interface VaultUpdateOptions {
  stdin?: boolean;
  merge?: boolean;
  ifRevision?: string;
  generate?: boolean;
  length?: string;
  json?: boolean;
}

function assertLinkedFieldsKept(links: VaultLink[], fields: Record<string, string>): void {
  const broken = links.filter((link) => !Object.hasOwn(fields, link.field));
  if (broken.length > 0) {
    const names = [...new Set(broken.map((link) => `\`${link.field}\``))].join(", ");
    throw new VaultCommandError(
      `Linked fields cannot be removed: ${names}. Run \`relic vault unlink\` first.`,
      "invalid_option",
    );
  }
}

async function readMergedInput(
  item: VaultRecord,
  generated: string | undefined,
  length: number,
  deps: VaultDeps,
): Promise<VaultInput> {
  const merge = parseVaultMergeText(await readPipedText(deps, '"name", "fields"'));
  if (generated) {
    assertNotProvided(merge.fields, generated);
    merge.fields = { ...merge.fields, [generated]: generatePassword(length) };
  }
  return mergeVaultInput(item, merge);
}

function sameContent(a: VaultInput, b: VaultInput): boolean {
  const names = Object.keys(a.fields);
  return (
    a.name === b.name &&
    names.length === Object.keys(b.fields).length &&
    names.every((name) => Object.hasOwn(b.fields, name) && a.fields[name] === b.fields[name])
  );
}

export async function vaultUpdate(
  id: string,
  options: VaultUpdateOptions,
  deps: VaultDeps,
): Promise<void> {
  requireReference(id);
  const length = parseLengthOption(options.length);
  const revision = parseRevisionOption(options.ifRevision);
  if (options.merge && !options.stdin) {
    throw new VaultCommandError("--merge needs --stdin.", "invalid_option");
  }
  await requireSession(deps);
  if (!options.stdin) {
    requireInteractive(deps, "Use `relic vault update <id> --stdin` in non-interactive shells.");
  }

  const store = await deps.store();
  const item = await store.getVaultItem(id);
  if (revision !== undefined && item.revision !== revision) {
    throw new VaultCommandError(ITEM_CHANGED_MESSAGE, "item_changed");
  }
  const skip = options.generate ? generatedField(item.kind) : undefined;

  let next: VaultDraft;
  if (options.merge) {
    next = await readMergedInput(item, skip, length, deps);
  } else if (options.stdin) {
    next = await readStdinInput(deps, options.generate);
    if (next.kind !== item.kind) {
      throw new VaultCommandError(
        "An item's kind cannot change. Add a new item instead.",
        "invalid_option",
      );
    }
  } else {
    if (VAULT_KIND_SPECS[item.kind].fields.some((spec) => spec.multiline)) {
      deps.terminal.note("Multiline fields are kept. Use --stdin to change them.");
    }
    const name = await deps.terminal.text("Name (leave empty to keep)", true);
    const kept = { ...item.fields };
    if (skip) delete kept[skip];
    const changed = await promptFields(item.kind, skip, deps, true);
    if (!name && !skip && Object.keys(changed).length === 0) {
      printUnchanged(item, options.json);
      return;
    }
    next = { kind: item.kind, name: name ?? item.name, fields: { ...kept, ...changed } };
  }
  if (skip && !options.merge) next = applyGenerated(next, length);

  const parsed = parseVaultInput(next);
  assertLinkedFieldsKept(item.links, parsed.fields);
  if (options.merge && sameContent(item, parsed)) {
    printUnchanged(item, options.json);
    return;
  }
  if (
    !options.merge &&
    Object.hasOwn(item.fields, EXPIRES_AT_FIELD) &&
    !Object.hasOwn(parsed.fields, EXPIRES_AT_FIELD)
  ) {
    deps.terminal.note("The replacement has no expires_at, so the expiry was removed.");
  }

  const updated = await store.updateVaultItem({
    ...item,
    name: parsed.name,
    fields: parsed.fields,
  });
  printReceipt("Updated", updated, options.json);
}

export interface VaultDeleteOptions {
  yes?: boolean;
  json?: boolean;
}

export async function vaultDelete(
  id: string,
  options: VaultDeleteOptions,
  deps: VaultDeps,
): Promise<void> {
  requireReference(id);
  if (options.json && !options.yes) {
    throw new VaultCommandError(
      "Confirmation required. Re-run with --yes (--json cannot show the confirmation prompt).",
      "invalid_option",
    );
  }
  await requireSession(deps);
  if (!options.yes) {
    requireInteractive(deps, "Confirmation required. Re-run with --yes in non-interactive shells.");
  }

  const store = await deps.store();
  const item = await store.getVaultItem(id);

  if (!options.yes) {
    const links = item.links.length;
    const suffix = links ? ` and its ${ui.plural(links, "link")}` : "";
    const question = `Delete "${item.name}"${suffix}? This cannot be undone.`;
    if (!(await deps.terminal.confirm(ui.toTerminalText(question)))) {
      throw new VaultCancelledError();
    }
  }

  await store.removeVaultItem(item);
  if (options.json) {
    printJson({ id: item.id, deleted: true });
    return;
  }
  ui.out.ok(`Deleted "${item.name}" (${item.id})`);
}

export interface VaultShowOptions {
  json?: boolean;
}

export async function vaultShow(
  id: string,
  options: VaultShowOptions,
  deps: VaultDeps,
): Promise<void> {
  requireReference(id);
  await requireSession(deps);
  const item = await (await deps.store()).getVaultItem(id);
  const metadata = {
    ...toVaultSummary(item),
    fields: presentFieldNames(item),
    links: item.links,
  };

  if (options.json) {
    printJson(metadata);
    return;
  }
  renderVaultItem(item);
}

/** What an item is, then the links it has. Field names only, never values. */
export function renderVaultItem(item: VaultRecord, to: ui.Printer = ui.out): void {
  const expiry = item.fields[EXPIRES_AT_FIELD];
  to.kv([
    ["Name", item.name],
    ["Kind", VAULT_KIND_SPECS[item.kind].label],
    ["ID", item.id],
    ["Revision", String(item.revision)],
    ["Updated", new Date(item.updatedAt).toLocaleString()],
    ["Expires", expiry && new Date(parseVaultTimestamp(expiry)).toISOString()],
    ["Fields", presentFieldNames(item).join(", ")],
    ["Links", item.links.length === 0 ? "none" : null],
  ]);
  if (item.links.length === 0) return;
  to.blank();
  renderVaultLinks(
    item.links.map((link) => ({ item, link })),
    false,
    to,
  );
}

export type VaultRevealOptions = Pick<DesktopFlags, "desktop" | "stdin" | "json">;

/** The checks that need neither the network nor the item, then the ticket. */
async function readRevealTicket(deps: VaultDeps): Promise<string> {
  assertDesktopAllowed(deps.env);
  if (!deps.terminal.stdoutIsPipe) {
    throw new VaultCommandError(
      "--desktop writes the value only to a pipe or a socket.",
      "invalid_option",
    );
  }
  return deps.readTicket();
}

/** Reveals exactly one field, and only after a person confirms it at a terminal or in the app. */
export async function vaultReveal(
  id: string,
  field: string,
  deps: VaultDeps,
  options: VaultRevealOptions = {},
): Promise<void> {
  const ticket =
    desktopMode(options, false) === "desktop" ? await readRevealTicket(deps) : undefined;
  requireReference(id);
  if (!isVaultFieldName(field)) throw new VaultCommandError("Unknown field.", "invalid_option");
  if (ticket === undefined && (isCi(deps.env) || !deps.terminal.interactive)) {
    throw new VaultCommandError(
      "Revealing a value needs a person at an interactive terminal. It is not available in CI or non-interactive shells.",
      "invalid_option",
    );
  }
  await requireSession(deps);

  const item = await (await deps.store()).getVaultItem(id);
  if (!Object.hasOwn(item.fields, field)) {
    throw new VaultCommandError(
      `This ${item.kind} item has no \`${field}\` field. Fields: ${presentFieldNames(item).join(", ")}.`,
      "invalid_option",
    );
  }

  if (ticket !== undefined) {
    const { id: itemId, revision } = item;
    await deps.requestConsent({ kind: "vault.reveal", itemId, field, revision }, ticket);
    const document = { id: itemId, field, revision, value: item.fields[field]! };
    deps.terminal.reveal(`${JSON.stringify(document, null, 2)}\n`);
    return;
  }

  const label = getVaultFieldSpec(item.kind, field)?.label ?? field;
  const question = `Print the ${label.toLowerCase()} of "${item.name}"?`;
  if (!(await deps.terminal.confirm(ui.toTerminalText(question)))) {
    throw new VaultCancelledError();
  }
  deps.terminal.reveal(item.fields[field]!);
}

export interface VaultLinkTargetOptions {
  as: string;
  environment: string;
  project?: string;
  profile?: string;
  folder?: string;
}

export interface VaultLinkOptions extends VaultLinkTargetOptions, DesktopFlags {
  field: string;
  override?: boolean;
}

export interface VaultUnlinkOptions extends VaultLinkTargetOptions {
  field?: string;
  json?: boolean;
}

function validateTargetOptions(options: VaultLinkTargetOptions): void {
  if (options.profile !== undefined && options.folder !== undefined) {
    throw new VaultCommandError("Use either --profile or --folder, not both.", "invalid_option");
  }
  if (!isDevelopmentEnvironment(options.environment)) {
    throw new VaultCommandError(
      `Vault links are limited to development environments: ${DEVELOPMENT_ENVIRONMENTS.join(", ")}.`,
      "invalid_option",
    );
  }
}

async function requireProjectId(deps: VaultDeps, project?: string): Promise<string> {
  const projectId = await deps.resolveProjectId(project);
  if (!projectId) throw new VaultCommandError(PROJECT_ID_REQUIRED_MESSAGE, "no_config");
  return projectId;
}

async function profileOutputNames(
  deps: VaultDeps,
  projectId: string,
  profile: string,
  environment: string,
): Promise<Set<string>> {
  const result = await deps.findConfig();
  if (!result) {
    throw new VaultCommandError("--profile needs the project's relic.toml.", "no_config");
  }
  if (result.config.project_id !== projectId) {
    throw new VaultCommandError(
      "relic.toml belongs to a different project. Profiles apply only to the configured project.",
      "invalid_option",
    );
  }
  const resolved = resolveProfile(result.config, profile, environment);
  return new Set(resolved.bindings.map((binding) => binding.as));
}

async function destinationNames(
  deps: VaultDeps,
  api: VaultApi,
  link: VaultLink,
): Promise<Set<string>> {
  if (link.profile) {
    return profileOutputNames(deps, link.projectId, link.profile, link.environment);
  }
  try {
    const names = await api.listSecretNames({
      projectId: link.projectId,
      environmentName: link.environment,
      folderName: link.folder,
    });
    return new Set(names.secrets.map((secret) => secret.key));
  } catch (err) {
    const code = parseConvexError(err).code;
    if (code === "FOLDER_NOT_FOUND") {
      throw new VaultCommandError(
        `Folder "${link.folder}" not found in ${link.environment}.`,
        "folder_not_found",
      );
    }
    if (code === "ENVIRONMENT_NOT_FOUND") {
      throw new VaultCommandError(
        `Environment "${link.environment}" not found.`,
        "environment_not_found",
      );
    }
    throw err;
  }
}

/** What `--review` prints and what the app confirms. It names the item by ID only. */
function toLinkAction(item: VaultRecord, link: VaultLink, projectName: string): ConsentAction {
  return {
    kind: "vault.link",
    itemId: item.id,
    revision: item.revision,
    field: link.field,
    as: link.as,
    projectId: link.projectId,
    projectName,
    environmentId: link.environmentId,
    environment: link.environment,
    profile: link.profile ?? null,
    folder: link.folder ?? null,
    override: link.override,
  };
}

/** Links one field, and only after a person confirms it at a terminal or in the app. */
export async function vaultLink(
  id: string,
  options: VaultLinkOptions,
  deps: VaultDeps,
): Promise<void> {
  const what = "Linking a vault field";
  const mode = guardedMode(options, what);
  let ticket = "";
  if (mode === "desktop") {
    assertDesktopAllowed(deps.env);
    ticket = await deps.readTicket();
  }
  if (
    mode === "terminal" &&
    (isCi(deps.env) || !deps.terminal.interactive || !deps.terminal.stdoutIsTTY)
  ) {
    throw new VaultCommandError(needsTerminalMessage(what), "invalid_option");
  }
  requireReference(id);
  validateTargetOptions(options);
  if (!isVaultFieldName(options.field)) {
    throw new VaultCommandError("--field is not a valid field name.", "invalid_option");
  }
  if (options.field === EXPIRES_AT_FIELD) {
    throw new VaultCommandError("Expiry metadata cannot be linked.", "invalid_option");
  }
  await requireSession(deps);
  const projectId = await requireProjectId(deps, options.project);

  const api = deps.api();
  // The project's name is for the person who confirms: two projects can both have "development".
  const [project, environments] = await Promise.all([
    api.getProject(projectId),
    api.getProjectEnvironments(projectId),
  ]);
  const environment = environments.find(
    (env) =>
      env.projectId === projectId && env.name.toLowerCase() === options.environment.toLowerCase(),
  );
  if (!environment || !isDevelopmentEnvironment(environment.name)) {
    throw new VaultCommandError(
      `Environment "${options.environment}" not found in this project.`,
      "environment_not_found",
    );
  }

  const store = await deps.store();
  const item = await store.getVaultItem(id);
  if (!Object.hasOwn(item.fields, options.field)) {
    throw new VaultCommandError(
      `This ${item.kind} item has no \`${options.field}\` field. Fields: ${presentFieldNames(item).join(", ")}.`,
      "invalid_option",
    );
  }

  const link = parseVaultLink({
    projectId,
    environmentId: environment.id,
    environment: environment.name,
    ...(options.profile !== undefined && { profile: options.profile }),
    ...(options.folder !== undefined && { folder: options.folder }),
    as: options.as,
    field: options.field,
    override: !!options.override,
  });
  const target = describeLinkTarget(link);

  const existing = await destinationNames(deps, api, link);
  if ([...existing].some((key) => key !== link.as && key.toUpperCase() === link.as.toUpperCase())) {
    throw new VaultCommandError(
      "A destination already exists with different casing.",
      "invalid_option",
    );
  }
  if (existing.has(link.as) && !link.override) {
    const exists = `${link.as} already exists in ${target}.`;
    throw new VaultCommandError(
      `${exists} Pass --override to replace it with the personal value.`,
      "invalid_option",
      {
        confirmation: "override",
        confirmationMessage: `${exists} The personal value replaces it in personal runs.`,
      },
    );
  }
  if (!existing.has(link.as) && link.override) {
    throw new VaultCommandError(
      `--override was given, but ${target} has no ${link.as} to replace.`,
      "invalid_option",
    );
  }

  const items = await store.listVaultItems();
  const taken = items.find((other) => other.links.some((l) => sameLinkDestination(l, link)));
  if (taken) {
    throw new VaultCommandError(
      `${link.as} in ${target} is already linked from vault item ${taken.id}.`,
      "invalid_option",
    );
  }

  const action = toLinkAction(item, link, project.name);
  if (mode === "review") {
    printJson({ action });
    return;
  }
  if (mode === "desktop") {
    await deps.requestConsent(action, ticket);
  } else {
    const label = getVaultFieldSpec(item.kind, link.field)?.label ?? link.field;
    const replaces = link.override ? ", in place of the project's value" : "";
    const question = `Deliver the ${label.toLowerCase()} of "${item.name}" to personal runs of "${project.name}" as ${link.as} in "${target}"${replaces}?`;
    if (!(await deps.terminal.confirm(ui.toTerminalText(question)))) {
      throw new VaultCancelledError();
    }
  }

  const updated = await store.updateVaultItem({ ...item, links: [...item.links, link] });
  if (mode === "desktop") {
    printJson({ ...toVaultSummary(updated), link });
    return;
  }
  const intent = link.override ? " (override)" : "";
  ui.out.ok(`Linked ${link.field} of "${item.name}" to ${link.as} in "${target}"${intent}`);
  ui.out.detail("Used only by personal development runs (--personal)");
}

export async function vaultUnlink(
  id: string,
  options: VaultUnlinkOptions,
  deps: VaultDeps,
): Promise<void> {
  requireReference(id);
  if (options.profile !== undefined && options.folder !== undefined) {
    throw new VaultCommandError("Use either --profile or --folder, not both.", "invalid_option");
  }
  await requireSession(deps);
  const projectId = await requireProjectId(deps, options.project);

  const store = await deps.store();
  const item = await store.getVaultItem(id);
  const folder = options.folder?.toLowerCase() ?? null;
  const matches = (link: VaultLink) =>
    link.projectId === projectId &&
    link.environment.toLowerCase() === options.environment.toLowerCase() &&
    (link.profile ?? null) === (options.profile ?? null) &&
    (link.folder?.toLowerCase() ?? null) === folder &&
    link.as === options.as &&
    (options.field === undefined || link.field === options.field);

  const removed = item.links.filter(matches);
  if (removed.length === 0) {
    throw new VaultCommandError(
      "No matching link on this item. See `relic vault links <id>`.",
      "invalid_option",
    );
  }

  const updated = await store.updateVaultItem({
    ...item,
    links: item.links.filter((link) => !matches(link)),
  });
  if (options.json) {
    printJson({ ...toVaultSummary(updated), removed });
    return;
  }
  const target = describeLinkTarget({
    environment: removed[0]!.environment,
    profile: options.profile,
    folder: options.folder,
  });
  ui.out.ok(`Unlinked ${options.as} in "${target}" from "${item.name}"`);
}

export interface VaultLinksOptions {
  json?: boolean;
}

export function renderVaultLinks(
  rows: { item: VaultRecord; link: VaultLink }[],
  showItem: boolean,
  to: ui.Printer = ui.out,
): void {
  if (rows.length === 0) {
    to.note("No links. Add one with `relic vault link`.");
    return;
  }
  printTable(
    [
      { header: "LINKED AS" },
      { header: "ITEM" },
      { header: "FIELD" },
      { header: "TARGET", style: pc.dim },
      { header: "PROJECT", style: pc.dim },
      { header: "NOTE" },
    ],
    rows.map(({ item, link }) => [
      link.as,
      showItem ? item.name : "",
      link.field,
      describeLinkTarget(link),
      link.projectId,
      link.override ? "override" : "",
    ]),
    to,
  );
}

export async function vaultLinks(
  id: string | undefined,
  options: VaultLinksOptions,
  deps: VaultDeps,
): Promise<void> {
  if (id !== undefined) requireReference(id);
  await requireSession(deps);
  const store = await deps.store();
  const items = id !== undefined ? [await store.getVaultItem(id)] : await store.listVaultItems();
  const rows = items.flatMap((item) => item.links.map((link) => ({ item, link })));

  if (options.json) {
    printJson(rows.map(({ item, link }) => ({ itemId: item.id, itemName: item.name, ...link })));
    return;
  }
  renderVaultLinks(rows, true);
}

export interface VaultExpiryOptions {
  at?: string;
  clear?: boolean;
  json?: boolean;
}

/** Sets or clears `expires_at` without touching values, links, name or kind. */
export async function vaultExpiry(
  id: string,
  options: VaultExpiryOptions,
  deps: VaultDeps,
): Promise<void> {
  requireReference(id);
  if ((options.at === undefined) === !options.clear) {
    throw new VaultCommandError("Pass either --at <timestamp> or --clear.", "invalid_option");
  }
  const expiresAt =
    options.at === undefined
      ? null
      : new Date(parseVaultTimestamp(options.at, "--at")).toISOString();
  await requireSession(deps);

  const store = await deps.store();
  const item = await store.getVaultItem(id);
  if (!supportsExpiry(item.kind)) {
    throw new VaultCommandError(`${item.kind} items do not track expiry.`, "invalid_option");
  }

  const { [EXPIRES_AT_FIELD]: current, ...rest } = item.fields;
  if (current === options.at) {
    if (options.json) printJson({ ...toVaultSummary(item), expiresAt });
    else ui.out.note("No changes");
    return;
  }
  const fields =
    options.at === undefined ? rest : { ...item.fields, [EXPIRES_AT_FIELD]: options.at };
  const parsed = parseVaultInput({ kind: item.kind, name: item.name, fields });
  const updated = await store.updateVaultItem({ ...item, fields: parsed.fields });

  if (options.json) {
    printJson({ ...toVaultSummary(updated), expiresAt });
    return;
  }
  const label = `"${updated.name}" (${updated.id})`;
  ui.out.ok(
    expiresAt ? `Set the expiry of ${label} to ${expiresAt}` : `Cleared the expiry of ${label}`,
  );
}

export interface VaultHealthOptions {
  within?: string;
  json?: boolean;
  failOnExpired?: boolean;
}

export function parseWithinOption(within?: string): number {
  if (within === undefined) return DEFAULT_HEALTH_WITHIN_DAYS;
  const value = /^\d{1,4}$/.test(within) ? Number(within) : Number.NaN;
  if (!Number.isInteger(value) || value > MAX_HEALTH_WITHIN_DAYS) {
    throw new VaultCommandError(
      `--within must be a whole number of days between 0 and ${MAX_HEALTH_WITHIN_DAYS}.`,
      "invalid_option",
    );
  }
  return value;
}

const STATUS_LABELS: Record<VaultHealthItem["status"], string> = {
  overdue: "overdue",
  due_soon: "due soon",
  unknown: "unknown",
  ok: "ok",
};

// Only an item that needs attention gets a color, as in `relic rotation status`.
const STATUS_STYLE: Record<VaultHealthItem["status"], (text: string) => string> = {
  overdue: pc.red,
  due_soon: pc.yellow,
  unknown: pc.dim,
  ok: pc.dim,
};

function relativeDays(expiresAt: string, now: number): string {
  const days = Math.round((Date.parse(expiresAt) - now) / 86_400_000);
  return days === 0 ? "today" : days > 0 ? `in ${days}d` : `${-days}d ago`;
}

/** The table, then one line that counts each status. Its drawing is the worst status there is. */
export function renderVaultHealth(
  report: VaultHealthReport,
  now: number,
  to: ui.Printer = ui.out,
): void {
  const { counts, items } = report;
  if (items.length === 0) {
    to.note("No items track expiry");
    return;
  }
  printTable(
    [
      { header: "NAME" },
      { header: "KIND", style: pc.dim },
      { header: "STATUS", style: (cell, row) => STATUS_STYLE[items[row]!.status](cell) },
      { header: "EXPIRES" },
      { header: "LINKS", align: "right" },
      { header: "ID", style: pc.dim },
      { header: "NOTE" },
    ],
    items.map((item) => [
      item.name,
      item.kind,
      STATUS_LABELS[item.status],
      item.expiresAt ? `${item.expiresAt} (${relativeDays(item.expiresAt, now)})` : "not set",
      item.linkCount ? String(item.linkCount) : "",
      item.id,
      [
        item.expirySource === "certificate" && "from the certificate",
        item.certificateUnreadable && "certificate unreadable",
      ]
        .filter(Boolean)
        .join(", "),
    ]),
    to,
  );
  to.blank();

  const statuses = ["overdue", "due_soon", "unknown", "ok"] as const;
  const worst =
    counts.overdue > 0 ? "fail" : counts.due_soon > 0 ? "warn" : counts.ok > 0 ? "ok" : "note";
  to[worst](
    statuses
      .filter((status) => counts[status] > 0)
      .map((status) => `${counts[status]} ${STATUS_LABELS[status]}`)
      .join(" · "),
  );
  to.detail(`Due soon means within ${ui.plural(report.withinDays, "day")}`);
  if (counts.unknown > 0) {
    to.detail("Set an expiry with `relic vault expiry <id> --at <timestamp>`");
  }
}

/** A local, read-only report. Nothing about it is written back to the vault or server. */
export async function vaultHealth(
  options: VaultHealthOptions,
  deps: VaultDeps,
  now: number = Date.now(),
): Promise<void> {
  const withinDays = parseWithinOption(options.within);
  await requireSession(deps);
  const items = await (await deps.store()).listVaultItems();
  const report = buildVaultHealthReport(items, now, withinDays);

  if (options.json) printJson(report);
  else renderVaultHealth(report, now);

  if (options.failOnExpired && report.counts.overdue > 0) {
    throw new VaultExpiredError(report.counts.overdue);
  }
}

export async function readBoundedStdin(
  stream: AsyncIterable<Uint8Array | string>,
  maxBytes: number,
): Promise<string> {
  const chunks: Uint8Array[] = [];
  let total = 0;
  for await (const chunk of stream) {
    const bytes = typeof chunk === "string" ? new TextEncoder().encode(chunk) : chunk;
    total += bytes.byteLength;
    if (total > maxBytes) {
      throw new VaultCommandError(`Input exceeds ${maxBytes} bytes.`, "invalid_option");
    }
    chunks.push(bytes);
  }
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks));
  } catch {
    throw new VaultCommandError("Input is not valid UTF-8.", "invalid_option");
  }
}

function unwrapPrompt<T>(value: T): Exclude<T, symbol> {
  if (p.isCancel(value)) throw new VaultCancelledError();
  return value as Exclude<T, symbol>;
}

function createTerminal(): VaultTerminal {
  const output = process.stderr;
  const required = (value: string | undefined) => (value ? undefined : "Required");
  return {
    get interactive() {
      return !!process.stdin.isTTY && !!process.stderr.isTTY;
    },
    get stdinIsTTY() {
      return !!process.stdin.isTTY;
    },
    get stdoutIsTTY() {
      return !!process.stdout.isTTY;
    },
    get stdoutIsPipe() {
      try {
        const stdout = fstatSync(1);
        return stdout.isFIFO() || stdout.isSocket();
      } catch {
        return false;
      }
    },
    readStdin: (maxBytes) => readBoundedStdin(stdinChunks(), maxBytes),
    confirm: async (message) =>
      unwrapPrompt(await p.confirm({ message, initialValue: false, output })),
    select: async (message, options) => unwrapPrompt(await p.select({ message, options, output })),
    text: async (message, optional) =>
      unwrapPrompt(await p.text({ message, output, validate: optional ? undefined : required })) ||
      undefined,
    secret: async (message, optional) =>
      unwrapPrompt(
        await p.password({ message, output, validate: optional ? undefined : required }),
      ) || undefined,
    note: (message) => ui.err.note(message),
    reveal: (value) => {
      process.stdout.write(process.stdout.isTTY ? `${value}\n` : value);
    },
  };
}

export function createVaultDeps(): VaultDeps {
  return {
    store: () => import("../lib/vault-store"),
    api: getApi,
    hasSession: hasActiveSession,
    resolveProjectId: resolveProjectIdWithConfig,
    findConfig: () => findConfig(),
    terminal: createTerminal(),
    readTicket: () => readTicket(),
    requestConsent: requestDesktopConsent,
    env: process.env,
  };
}

export function toVaultFailure(err: unknown): Failure {
  if (err instanceof VaultCommandError) {
    return { code: err.code, message: err.message, ...err.details };
  }
  if (err instanceof DesktopConsentError) {
    return { code: err.code, message: err.message };
  }
  if (err instanceof VaultValidationError || err instanceof ProfileError) {
    return { code: "invalid_option", message: err.message };
  }
  if (err instanceof VaultCancelledError) return { code: "failed", message: "Cancelled" };
  if (err instanceof PasswordPromptCancelledError) return { code: "failed", message: err.message };
  if (err instanceof VaultItemNotFoundError) return { code: err.code, message: err.message };
  const shared = sharedFailure(err);
  if (shared) return shared;
  // Do not forward arbitrary transport/parser errors, which can echo the request.
  const { code } = parseConvexError(err);
  if (code === "INVALID_RESOURCE_STATE") {
    return { code: "item_changed", message: ITEM_CHANGED_MESSAGE };
  }
  // The backend's answer when the item was deleted between the read and the write.
  if (code === "SECRET_NOT_FOUND") return toVaultFailure(new VaultItemNotFoundError());
  return (
    // The server words these itself, so they are safe to show.
    serverRefusal(err) ?? {
      code: "failed",
      message: "Vault operation failed. Check your login, item ID and encryption keys.",
    }
  );
}

async function runVaultAction(
  action: string,
  json: boolean | undefined,
  fn: (deps: VaultDeps) => Promise<void>,
): Promise<void> {
  try {
    await fn(createVaultDeps());
    trackEvent("cli_command_executed", { command: "vault", action });
  } catch (err) {
    const failure = toVaultFailure(err);
    const isCancel =
      err instanceof VaultCancelledError || err instanceof PasswordPromptCancelledError;
    if (!json) ui.err[isCancel ? "note" : "fail"](failure.message);
    // A JSON health report is already on stdout with the counts; a second document breaks parsers.
    else if (!(err instanceof VaultExpiredError)) printJsonError(failure);
    await exitWithTelemetry(1);
  }
}

const PROJECT_OPTION = "Project ID (optional, defaults to relic.toml or RELIC_PROJECT_ID)";
const DEV_ENVIRONMENT_OPTION = `Development environment (${DEVELOPMENT_ENVIRONMENTS.join(", ")})`;

const ADD_HELP = `
Values are never accepted as flags. Enter them at masked prompts, or pipe one
JSON document with --stdin (max ${MAX_VAULT_INPUT_BYTES / 1024} KiB):

  {"kind": "login", "name": "Staging admin", "fields": {"username": "...", "password": "..."}}

Kinds and fields (* required):
${VAULT_KINDS.map(
  (kind) =>
    `  ${kind.padEnd(12)}${VAULT_KIND_SPECS[kind].fields
      .map((f) => `${f.name}${f.required ? "*" : ""}`)
      .join(
        ", ",
      )}${VAULT_KIND_SPECS[kind].requireOneOf ? ` (one of ${VAULT_KIND_SPECS[kind].requireOneOf!.join("/")})` : ""}`,
).join("\n")}

${EXPIRES_AT_FIELD} is an ISO 8601 time with a timezone, e.g. 2027-01-31T00:00:00Z.
Change it later with \`relic vault expiry <id> --at <timestamp>\` or --clear.
`;

export function registerVaultCommands(program: Command): void {
  const vault = program
    .command("vault")
    .description("Manage personal credentials in your private vault");

  vault
    .command("list")
    .description("List vault items (metadata only, never values)")
    .option("--json", "Print machine-readable JSON")
    .option(
      "--with-expiry",
      "Include effective expiration dates and unreadable certificate warnings",
    )
    .action((options: VaultListOptions) =>
      runVaultAction("list", options.json, (deps) => vaultList(options, deps)),
    );

  vault
    .command("add")
    .description("Add a credential with masked prompts or --stdin")
    .option("--stdin", "Read one JSON item from stdin")
    .option("--kind <kind>", `Item kind: ${VAULT_KINDS.join(", ")}`)
    .option("--generate", "Generate the password (login, database) or value (secret)")
    .option("--length <n>", `Generated password length (default: ${DEFAULT_PASSWORD_LENGTH})`)
    .option("--json", "Print the new item's metadata as JSON")
    .addHelpText("after", ADD_HELP)
    .action((options: VaultAddOptions) =>
      runVaultAction("add", options.json, (deps) => vaultAdd(options, deps)),
    );

  vault
    .command("update")
    .description("Change a credential, keeping its reference and links")
    .argument("<id>", "Vault item ID")
    .option("--stdin", "Read the full replacement item as JSON from stdin")
    .option("--merge", "With --stdin, change only the given name and fields (null removes a field)")
    .option("--if-revision <n>", "Only update if the item is still at this revision")
    .option("--generate", "Generate a new password (login, database) or value (secret)")
    .option("--length <n>", `Generated password length (default: ${DEFAULT_PASSWORD_LENGTH})`)
    .option("--json", "Print the updated item's metadata as JSON")
    .action((id: string, options: VaultUpdateOptions) =>
      runVaultAction("update", options.json, (deps) => vaultUpdate(id, options, deps)),
    );

  vault
    .command("delete")
    .description("Delete a vault item and its links")
    .argument("<id>", "Vault item ID")
    .option("-y, --yes", "Skip the confirmation prompt")
    .option("--json", "Print machine-readable JSON (needs --yes)")
    .action((id: string, options: VaultDeleteOptions) =>
      runVaultAction("delete", options.json, (deps) => vaultDelete(id, options, deps)),
    );

  vault
    .command("show")
    .description("Show an item's metadata, field names and links (never values)")
    .argument("<id>", "Vault item ID")
    .option("--json", "Print machine-readable JSON")
    .action((id: string, options: VaultShowOptions) =>
      runVaultAction("show", options.json, (deps) => vaultShow(id, options, deps)),
    );

  vault
    .command("reveal")
    .description("Print one field after confirming at an interactive terminal")
    .argument("<id>", "Vault item ID")
    .argument("<field>", "Field name (see relic vault show)")
    .option(
      "--desktop",
      "For Relic Desktop: confirm in the app instead of the terminal (needs --stdin and --json)",
    )
    .option("--stdin", "Read the one-time ticket from stdin")
    .option("--json", "Print the result as JSON")
    .action((id: string, field: string, options: VaultRevealOptions) =>
      runVaultAction("reveal", options.json, (deps) => vaultReveal(id, field, deps, options)),
    );

  vault
    .command("link")
    .description("Deliver an item's field to personal development runs")
    .argument("<id>", "Vault item ID")
    .requiredOption("--as <name>", "Environment variable name to deliver")
    .requiredOption("--field <name>", "Item field to deliver")
    .requiredOption("-e, --environment <name>", DEV_ENVIRONMENT_OPTION)
    .option("-p, --project <id>", PROJECT_OPTION)
    .option("--profile <name>", "Profile in relic.toml")
    .option("-f, --folder <name>", "Folder name")
    .option("--override", "Replace an existing project value of the same name")
    .option(
      "--review",
      "For Relic Desktop: print what there is to review and change nothing (needs --json)",
    )
    .option(
      "--desktop",
      "For Relic Desktop: confirm in the app instead of the terminal (needs --stdin and --json)",
    )
    .option("--stdin", "Read the one-time ticket from stdin")
    .option("--json", "Print the result as JSON")
    .action((id: string, options: VaultLinkOptions) =>
      runVaultAction("link", options.json, (deps) => vaultLink(id, options, deps)),
    );

  vault
    .command("unlink")
    .description("Remove a link from a vault item")
    .argument("<id>", "Vault item ID")
    .requiredOption("--as <name>", "Linked environment variable name")
    .requiredOption("-e, --environment <name>", "Environment name")
    .option("--field <name>", "Only remove the link for this field")
    .option("-p, --project <id>", PROJECT_OPTION)
    .option("--profile <name>", "Profile in relic.toml")
    .option("-f, --folder <name>", "Folder name")
    .option("--json", "Print the item's metadata and the removed links as JSON")
    .action((id: string, options: VaultUnlinkOptions) =>
      runVaultAction("unlink", options.json, (deps) => vaultUnlink(id, options, deps)),
    );

  vault
    .command("links")
    .description("List links for one item or the whole vault (never values)")
    .argument("[id]", "Vault item ID")
    .option("--json", "Print machine-readable JSON")
    .action((id: string | undefined, options: VaultLinksOptions) =>
      runVaultAction("links", options.json, (deps) => vaultLinks(id, options, deps)),
    );

  vault
    .command("expiry")
    .description("Set or clear an item's expiry without changing its values")
    .argument("<id>", "Vault item ID")
    .option("--at <timestamp>", "ISO 8601 time with a timezone, e.g. 2027-01-31T00:00:00Z")
    .option("--clear", "Remove the expiry")
    .option("--json", "Print the item's metadata as JSON")
    .action((id: string, options: VaultExpiryOptions) =>
      runVaultAction("expiry", options.json, (deps) => vaultExpiry(id, options, deps)),
    );

  vault
    .command("health")
    .description("Report overdue and soon-to-expire credentials (local, metadata only)")
    .option(
      "--within <days>",
      `Days ahead that count as due soon (default: ${DEFAULT_HEALTH_WITHIN_DAYS})`,
    )
    .option("--json", "Print machine-readable JSON")
    .option("--fail-on-expired", "Exit with status 1 when any item is overdue")
    .action((options: VaultHealthOptions) =>
      runVaultAction("health", options.json, (deps) => vaultHealth(options, deps)),
    );
}
