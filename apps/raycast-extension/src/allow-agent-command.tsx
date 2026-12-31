import {
  Action,
  ActionPanel,
  Form,
  Icon,
  List,
  open,
  popToRoot,
  showToast,
  Toast,
} from "@raycast/api";
import { useCachedState, usePromise } from "@raycast/utils";
import { useEffect, useMemo, useState } from "react";
import { useProjects } from "./components/environments";
import { ErrorView, showError } from "./components/errors";
import {
  addAgentCommand,
  type PolicyFile,
  readPolicyFile,
  repeatedKey,
  splitCommand,
} from "./lib/agents";
import { relic } from "./lib/client";

type Problems = { file?: string; command?: string; environment?: string; keys?: string };

export default function AllowAgentCommand() {
  const projects = useProjects();
  // Only the path stays between uses.
  const [paths, setPaths] = useCachedState<string[]>("policy-file", []);
  const [command, setCommand] = useState("");
  const [chosenEnvironment, setChosenEnvironment] = useState("");
  const [keys, setKeys] = useState<string[]>([]);
  const [lease, setLease] = useState(false);
  const [output, setOutput] = useState(false);
  const [problems, setProblems] = useState<Problems>({});

  const chosen = paths[0];
  const { file, fileProblem } = useMemo((): { file?: PolicyFile; fileProblem?: string } => {
    if (!chosen) return {};
    try {
      return { file: readPolicyFile(chosen) };
    } catch (error) {
      return { fileProblem: (error as Error).message };
    }
  }, [chosen]);
  const project = projects.data?.find((candidate) => candidate.id === file?.projectId);
  const environments = project?.environments ?? [];
  const environment =
    environments.find(({ name }) => name === chosenEnvironment)?.name ?? environments[0]?.name;

  // Not cached: secret names stay in memory.
  const names = usePromise(
    async (projectId: string, name: string) => ({
      place: `${projectId}/${name}`,
      keys: (await relic.secretNames({ projectId, environment: name })).map((secret) =>
        secret.folder ? `${secret.folder}/${secret.name}` : secret.name,
      ),
    }),
    [project?.id ?? "", environment ?? ""],
    { execute: Boolean(project && environment), onError: showError },
  );
  const available =
    names.data?.place === `${project?.id}/${environment}`
      ? [...new Set(names.data?.keys)].sort((a, b) => a.localeCompare(b))
      : [];

  // Once the form shows, it stays: a failed refresh must not drop what someone typed.
  const failedRefresh = projects.data && projects.error;
  useEffect(() => {
    if (failedRefresh) showError(failedRefresh);
  }, [failedRefresh]);

  if (!projects.data) {
    if (!projects.error || projects.isLoading) return <Form isLoading />;
    return (
      <List searchBarPlaceholder="Allow Agent Command">
        <ErrorView error={projects.error} onRetry={projects.revalidate} />
      </List>
    );
  }

  const missingProject =
    file && !project && !projects.isLoading ? "Your account has no such project." : undefined;
  const clear = (field: keyof Problems) =>
    setProblems((current) => ({ ...current, [field]: undefined }));

  async function submit() {
    const args = splitCommand(command);
    const repeated = repeatedKey(keys);
    const found: Problems = {
      file: chosen ? undefined : "Choose a folder",
      command: args ? undefined : "Enter one command without pipes, variables, or wildcards",
      environment: project && !environment ? "This project has no environment" : undefined,
      keys: repeated
        ? `${repeated} is chosen twice`
        : keys.length > 0
          ? undefined
          : "Choose at least one key",
    };
    setProblems(found);
    if (!args || !file || !project || !environment || Object.values(found).some(Boolean)) return;
    try {
      addAgentCommand(file, {
        command: args,
        environment,
        keys,
        lease: lease ? "15m" : undefined,
        output: output ? "redacted-tail" : undefined,
      });
      await popToRoot();
      await showToast({
        style: Toast.Style.Success,
        title: "Added to relic.toml",
        primaryAction: { title: "Open File", onAction: () => open(file.path) },
      });
    } catch (error) {
      await showError(error);
    }
  }

  return (
    <Form
      isLoading={projects.isLoading || names.isLoading}
      actions={
        <ActionPanel>
          <Action.SubmitForm title="Add to Relic.toml" icon={Icon.Check} onSubmit={submit} />
        </ActionPanel>
      }
    >
      <Form.FilePicker
        id="file"
        title="Folder"
        info="The folder your agent opens. It holds relic.toml."
        allowMultipleSelection={false}
        canChooseDirectories
        value={paths}
        error={fileProblem ?? missingProject ?? problems.file}
        onChange={(next) => {
          setPaths(next);
          if (next[0] !== chosen) setKeys([]);
          clear("file");
        }}
      />
      <Form.TextField
        id="command"
        title="Command"
        placeholder="npm test"
        info="The exact command. An agent can't add arguments to it. Once the file has an entry, agents that use the original MCP tools can run only the commands in it."
        value={command}
        error={problems.command}
        onChange={(next) => {
          setCommand(next);
          clear("command");
        }}
      />
      <Form.Dropdown
        id="environment"
        title="Environment"
        value={environment ?? ""}
        error={problems.environment}
        onChange={(next) => {
          if (next !== environment) setKeys([]);
          setChosenEnvironment(next);
          clear("environment");
        }}
      >
        {environments.map(({ id, name }) => (
          <Form.Dropdown.Item key={id} value={name} title={name} />
        ))}
      </Form.Dropdown>
      <Form.TagPicker
        id="keys"
        title="Keys"
        placeholder="DATABASE_URL"
        value={keys}
        error={problems.keys}
        onChange={(next) => {
          setKeys(next);
          clear("keys");
        }}
      >
        {available.map((key) => (
          <Form.TagPicker.Item key={key} value={key} title={key} icon={Icon.Key} />
        ))}
      </Form.TagPicker>
      <Form.Checkbox
        id="lease"
        title="Limits"
        label="Database lease"
        info="Replaces the PostgreSQL URL with a role that ends with the command, or after 15 minutes. Needs Relic CLI 0.20.0 or later for everyone who uses this file."
        value={lease}
        onChange={setLease}
      />
      <Form.Checkbox
        id="output"
        label="Show the agent the end of a failed run"
        info="Relic removes the values it knows, but can miss a changed one. Needs Relic CLI 0.20.0 or later for everyone who uses this file."
        value={output}
        onChange={setOutput}
      />
    </Form>
  );
}
