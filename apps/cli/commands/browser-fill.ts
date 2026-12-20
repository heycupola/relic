import { assessVaultItem } from "../lib/vault-health";
import { EXPIRES_AT_FIELD } from "../lib/vault-model";
import type { VaultRecord } from "../lib/vault-store";
import { OSASCRIPT_PATH, quoteForDisplay } from "../mcp/approval";
import { readSingleFrame } from "./browser-host";

const DOCUMENT_ID = /^(?:[a-f0-9]{32}|[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})$/i;
const UNSAFE_TEXT = /[\p{Cc}\p{Cs}]/u;

// Only this fixed program is executed. Labels arrive as JSON on stdin; only an
// index comes back. Neither the password nor the vault record ID goes to macOS.
const CHOOSER = `ObjC.import("Foundation");
function run() {
  var data = $.NSFileHandle.fileHandleWithStandardInput.readDataToEndOfFile;
  var input = JSON.parse($.NSString.alloc.initWithDataEncoding(data, $.NSUTF8StringEncoding).js);
  var app = Application.currentApplication();
  app.includeStandardAdditions = true;
  var selection = app.chooseFromList(input.labels, {
    withTitle: "Relic Fill", withPrompt: "Choose a login for " + input.origin,
    okButtonName: "Continue", multipleSelectionsAllowed: false, emptySelectionAllowed: false
  });
  if (!selection || selection.length !== 1) return "DENY";
  var index = input.labels.indexOf(selection[0]);
  if (index < 0) return "DENY";
  var answer = app.displayDialog("Fill on " + input.origin + "?\\n\\n" + input.labels[index] +
    "\\n\\nThis site can read both fields.\\nActive document: " + input.documentId, {
    withTitle: "Relic Fill", buttons: ["Cancel", "Fill once"],
    defaultButton: "Cancel", cancelButton: "Cancel", givingUpAfter: 45
  });
  return !answer.gaveUp && answer.buttonReturned === "Fill once" ? String(index) : "DENY";
}`;

interface FillDeps {
  platform: string;
  extensionId: string | undefined;
  input: AsyncIterable<Uint8Array>;
  list: () => Promise<VaultRecord[]>;
  dialog: (argv: string[], stdin: Uint8Array) => { exitCode: number | null; stdout: Uint8Array };
  now?: () => number;
}

function httpsOrigin(url: unknown): string | null {
  if (
    typeof url !== "string" ||
    url.length > 2048 ||
    url.trim() !== url ||
    UNSAFE_TEXT.test(url) ||
    !/^https:\/\/(?:[\p{L}\p{N}.-]+|\[[a-f\d:.]+\])(?::\d{1,5})?(?:[/?#]|$)/iu.test(url)
  ) {
    return null;
  }
  try {
    return new URL(url).origin;
  } catch {
    return null;
  }
}

function current(item: VaultRecord, now: number): boolean {
  return (
    item.fields[EXPIRES_AT_FIELD] === undefined || assessVaultItem(item, now, 0).status === "ok"
  );
}

/** Denial, no match, invalid input and internal failures are indistinguishable. */
export async function handleBrowserFill(
  args: readonly string[],
  deps: FillDeps,
): Promise<{ username: string; password: string } | null> {
  if (
    deps.platform !== "darwin" ||
    !deps.extensionId ||
    !/^[a-p]{32}$/.test(deps.extensionId) ||
    args.length !== 1 ||
    args[0] !== `chrome-extension://${deps.extensionId}/`
  ) {
    return null;
  }

  try {
    const payload = await readSingleFrame(deps.input, { maxBytes: 1024 });
    const text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(payload);
    const request = JSON.parse(text);
    const { origin, documentId } = request;
    if (
      JSON.stringify(request) !== text || // Chrome's compact JSON, no duplicate keys
      Object.keys(request).length !== 3 ||
      request.method !== "vault.fill" ||
      typeof documentId !== "string" ||
      !DOCUMENT_ID.test(documentId) ||
      !/[1-9a-f]/i.test(documentId) ||
      typeof origin !== "string" ||
      origin.length > 270 ||
      httpsOrigin(origin) !== origin
    ) {
      return null;
    }

    // Do not launch a late dialog after the requesting popup has timed out.
    let timer: ReturnType<typeof setTimeout>;
    const records = await Promise.race([
      deps.list(),
      new Promise<null>((resolve) => {
        timer = setTimeout(() => resolve(null), 12_000);
      }),
    ]).finally(() => clearTimeout(timer));
    if (!records) return null;

    const now = deps.now ?? Date.now;
    const matches = [];
    for (const item of records) {
      if (
        item.kind !== "login" ||
        httpsOrigin(item.fields.url) !== origin ||
        !current(item, now())
      ) {
        continue;
      }
      const { username, password } = item.fields;
      if (
        !username ||
        username !== username.trim() ||
        username.length > 256 ||
        UNSAFE_TEXT.test(username) ||
        !password ||
        password.length > 4096 ||
        UNSAFE_TEXT.test(password)
      ) {
        continue;
      }
      const label = `Username: ${quoteForDisplay(username)}  ·  Title: ${quoteForDisplay(item.name)}`;
      if (label.length > 400 || matches.length >= 20) return null;
      matches.push({ item, label, username, password });
    }
    const labels = matches.map(({ label }) => label);
    if (!labels.length || new Set(labels).size !== labels.length) return null;

    const { exitCode, stdout } = deps.dialog(
      [OSASCRIPT_PATH, "-l", "JavaScript", "-e", CHOOSER],
      new TextEncoder().encode(JSON.stringify({ origin, documentId, labels })),
    );
    const answer = new TextDecoder().decode(stdout);
    if (exitCode !== 0 || !/^(?:0|[1-9]\d?)\n?$/.test(answer)) return null;
    const chosen = matches[Number(answer)];
    if (!chosen || !current(chosen.item, now())) return null;
    return { username: chosen.username, password: chosen.password };
  } catch {
    return null;
  }
}

/** `relic browser-fill <calling-extension-origin>`; stdout is exclusively a native frame. */
export async function runBrowserFill(args: string[]): Promise<void> {
  const login = await handleBrowserFill(args, {
    platform: process.platform,
    extensionId: process.env.RELIC_BROWSER_FILL_EXTENSION_ID,
    input: process.stdin,
    list: async () => (await import("../lib/vault-store")).listVaultItems(),
    dialog: (argv, stdin) =>
      Bun.spawnSync(argv, {
        stdin,
        stdout: "pipe",
        stderr: "ignore",
        env: { PATH: "/usr/bin:/bin" },
        timeout: 60_000,
        killSignal: "SIGKILL",
      }),
  });
  if (!login) process.exitCode = 1;
  const body = JSON.stringify(login ?? { ok: false });
  const frame = Buffer.alloc(4 + Buffer.byteLength(body));
  frame.writeUInt32LE(frame.length - 4);
  frame.write(body, 4);
  await new Promise<void>((resolve) => process.stdout.write(frame, () => resolve()));
}
