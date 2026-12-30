import * as vscode from "vscode";
import { agentCommandToml, policyKey, splitCommand } from "./core/agentPolicy";
import { quoteArg, shellKindFor } from "./core/args";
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
