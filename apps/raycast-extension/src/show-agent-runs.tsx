import { Action, ActionPanel, Color, Icon, Keyboard, List } from "@raycast/api";
import { usePromise } from "@raycast/utils";
import { useState } from "react";
import { useProjects } from "./components/environments";
import { ErrorView } from "./components/errors";
import { agentRunFailed, agentRunKeys } from "./lib/agents";
import { relic } from "./lib/client";

export default function ShowAgentRuns() {
  const projects = useProjects();
  const [projectId, setProjectId] = useState("");

  // Not cached: key names stay in memory.
  const runs = usePromise(
    async (id: string) => ({ projectId: id, items: await relic.agentRuns(id) }),
    [projectId],
    { execute: projectId !== "", onError: () => {} },
  );
  // usePromise keeps the old data while it loads. Runs of another project must not show.
  const loaded = runs.data?.projectId === projectId ? runs.data.items : undefined;

  const hasProjects = (projects.data?.length ?? 0) > 0;
  const error = projects.error ?? runs.error;
  const isLoading = projects.isLoading || runs.isLoading || (projectId !== "" && !loaded && !error);
  const refresh = () => {
    projects.revalidate();
    if (projectId) runs.revalidate();
  };
  // Who ran it says something only when more than one person did.
  const showsPeople = new Set(loaded?.map((run) => run.userEmail)).size > 1;

  const actions = (
    <ActionPanel>
      {projectId && (
        <Action.OpenInBrowser
          title="Open Activity in Dashboard"
          icon={Icon.Globe}
          url={`https://withrelic.com/dashboard/activity/${encodeURIComponent(projectId)}`}
        />
      )}
      <Action
        title="Refresh"
        icon={Icon.ArrowClockwise}
        shortcut={Keyboard.Shortcut.Common.Refresh}
        onAction={refresh}
      />
    </ActionPanel>
  );

  return (
    <List
      isLoading={isLoading}
      searchBarPlaceholder="Search runs by key or result"
      searchBarAccessory={
        hasProjects ? (
          <List.Dropdown tooltip="Project" storeValue onChange={setProjectId}>
            {projects.data?.map(({ id, name }) => (
              <List.Dropdown.Item key={id} value={id} title={name} />
            ))}
          </List.Dropdown>
        ) : undefined
      }
    >
      {error && !isLoading ? (
        <ErrorView error={error} onRetry={refresh} />
      ) : (
        <>
          {!isLoading && (
            <List.EmptyView
              icon={Icon.Terminal}
              title={hasProjects ? "No Agent Runs" : "No Projects"}
              actions={actions}
            />
          )}
          {!error &&
            loaded?.map((run) => (
              <List.Item
                key={run.id}
                title={[run.environment, run.folder].filter(Boolean).join("/") || "-"}
                subtitle={agentRunKeys(run)}
                keywords={[...run.keys, run.result]}
                accessories={[
                  ...(showsPeople && run.userEmail ? [{ text: run.userEmail }] : []),
                  ...(run.rule === null ? [] : [{ text: `entry ${run.rule}` }]),
                  agentRunFailed(run)
                    ? { tag: { value: run.result, color: Color.Orange } }
                    : { text: run.result },
                  { date: new Date(run.requestedAt) },
                ]}
                actions={actions}
              />
            ))}
        </>
      )}
    </List>
  );
}
