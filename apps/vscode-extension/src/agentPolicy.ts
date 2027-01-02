import * as vscode from "vscode";
import { agentCommandToml, policyKey, splitCommand, suggestionSummary } from "./core/agentPolicy";
import { quoteArg, shellKindFor } from "./core/args";
import { type PolicySuggestion, RelicCliError } from "./core/cli";
import type { RelicProject } from "./projects";
import type { RelicService } from "./relic";

/** Writes an entry into relic.toml in the editor and leaves saving to the person. */
export async function addAgentCommand(relic: RelicService, project: RelicProject): Promise<void> {
  const line = await vscode.window.showInputBox({
    title: "Allow a command for agents",
    prompt: "The exact command. An agent can't add arguments to it.",
    placeHolder: "npm test",
    validateInput: (value) =>
      splitCommand(value) ? undefined : "Enter one command without pipes, variables or wildcards.",
  });
  const command = line && splitCommand(line);
  if (!command) return;

  const environment = await relic.pickEnvironmentName(project, "Environment for this command");
  if (!environment) return;

  let names: string[];
  try {
    const { secrets } = await relic.cli.secretNames(
      project.projectId,
      environment,
      project.root.fsPath,
    );
    names = [...new Set(secrets.map(policyKey))].sort();
  } catch (err) {
    await relic.showProblem(err);
    return;
  }
  if (names.length === 0) {
    void vscode.window.showWarningMessage(`"${environment}" has no secrets yet.`);
    return;
  }
  const keys = await vscode.window.showQuickPick(names, {
    canPickMany: true,
    placeHolder: "Keys that the command gets",
  });
  if (!keys?.length) return;

  const settings = await vscode.window.showQuickPick(
    [
      {
        label: "Database lease",
        detail: "Replace the PostgreSQL URL with a role that ends with the command, or after 15m.",
        id: "lease",
      },
      {
        label: "End of failed output",
        detail: "Show the agent the last lines of a failed run. Redaction can miss a value.",
        id: "output",
      },
    ],
    { canPickMany: true, placeHolder: "Optional settings. Both need Relic CLI 0.20.0 or later" },
  );
  if (!settings) return;
  const chosen = new Set(settings.map((item) => item.id));

  const document = await vscode.workspace.openTextDocument(project.configUri);
  const existing = document.getText();
  const added = agentCommandToml(existing, {
    command,
    environment,
    keys,
    lease: chosen.has("lease") ? "15m" : undefined,
    output: chosen.has("output") ? "redacted-tail" : undefined,
  });
  const end = document.positionAt(existing.length);
  const edit = new vscode.WorkspaceEdit();
  edit.insert(project.configUri, end, added);
  await vscode.workspace.applyEdit(edit);
  const last = document.positionAt(document.getText().length);
  await vscode.window.showTextDocument(document, { selection: new vscode.Range(last, last) });
}

export function showAgentRuns(relic: RelicService, project: RelicProject): void {
  // A shell keeps the list on screen after the command ends.
  const terminal = vscode.window.createTerminal({
    name: "Relic: agent runs",
    cwd: project.root,
    iconPath: new vscode.ThemeIcon("lock"),
  });
  const kind = shellKindFor(process.platform, vscode.env.shell);
  const cli = quoteArg(relic.cli.path, kind);
  const invoke = kind === "powershell" && cli !== relic.cli.path ? `& ${cli}` : cli;
  terminal.show();
  terminal.sendText(`${invoke} agent log`);
}

const SUGGESTION_SCHEME = "relic-policy";

/** Holds the suggested file for the right side of the diff. */
export class PolicySuggestionContent implements vscode.TextDocumentContentProvider {
  static readonly scheme = SUGGESTION_SCHEME;
  private readonly changed = new vscode.EventEmitter<vscode.Uri>();
  readonly onDidChange = this.changed.event;
  private readonly files = new Map<string, string>();

  show(config: vscode.Uri, text: string): vscode.Uri {
    const uri = config.with({ scheme: SUGGESTION_SCHEME });
    this.files.set(uri.toString(), text);
    this.changed.fire(uri);
    return uri;
  }

  provideTextDocumentContent(uri: vscode.Uri): string {
    return this.files.get(uri.toString()) ?? "";
  }

  dispose(): void {
    this.changed.dispose();
  }
}

/** Shows a smaller policy as a diff. It changes relic.toml only when asked, and doesn't save it. */
export async function suggestAgentPolicy(
  relic: RelicService,
  project: RelicProject,
  content: PolicySuggestionContent,
): Promise<void> {
  const document = await vscode.workspace.openTextDocument(project.configUri);
  // The CLI reads the file on disk.
  if (document.isDirty) {
    void vscode.window.showWarningMessage("Save relic.toml first, then try again.");
    return;
  }
  const before = document.getText();
  let suggestion: PolicySuggestion;
  try {
    suggestion = await vscode.window.withProgress(
      {
        location: vscode.ProgressLocation.Notification,
        title: "Relic: comparing the agent policy",
      },
      () => relic.cli.suggestPolicy(project.root.fsPath),
    );
  } catch (err) {
    // The rest of the extension works with this CLI, so its status stays as it is.
    if (err instanceof RelicCliError && err.kind === "outdated") {
      void vscode.window.showWarningMessage(err.message);
    } else {
      await relic.showProblem(err);
    }
    return;
  }

  const summary = suggestionSummary(suggestion);
  const { updated } = suggestion;
  if (updated === null) {
    void vscode.window.showInformationMessage(summary);
    return;
  }
  await vscode.commands.executeCommand(
    "vscode.diff",
    project.configUri,
    content.show(project.configUri, updated),
    "relic.toml: smaller agent policy",
  );
  const action = await vscode.window.showInformationMessage(
    `${summary} Relic sees which keys a command was given, not which ones it read.`,
    "Change relic.toml",
  );
  if (!action) return;
  if (document.isClosed || document.getText() !== before) {
    void vscode.window.showWarningMessage("relic.toml changed in the meantime. Try again.");
    return;
  }
  const edit = new vscode.WorkspaceEdit();
  const all = new vscode.Range(document.positionAt(0), document.positionAt(before.length));
  edit.replace(project.configUri, all, updated);
  await vscode.workspace.applyEdit(edit);
  await vscode.window.showTextDocument(document);
}
