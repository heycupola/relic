/** @jsxImportSource @opentui/react */
import { useKeyboard } from "@opentui/react";
import { useListNavigation } from "../../hooks/useListNavigation";
import { useTheme } from "../../theme/context";
import {
  type AgentPass,
  passEntries,
  passEnvironments,
  passKeys,
  passRuns,
  passTimeLeft,
} from "../../utils/agentPasses";
import { Dialog, type DialogLayout } from "../ui/Dialog";
import { type RowContent, ScrollList, SkeletonRows } from "../ui/List";
import { clip } from "../ui/segments";

const TIME_WIDTH = 14;
const RUNS_WIDTH = 13;
const ENTRIES_WIDTH = 10;
const ENVIRONMENT_WIDTH = 20;

interface AgentPassesViewProps {
  /** Null while they are on the way. */
  passes: AgentPass[] | null;
  error: string | null;
  layout: DialogLayout;
  onEnd: (id: string) => void;
  onBack: () => void;
}

/** The job passes that agents have now. It takes the place of the agent runs. */
export function AgentPassesView({ passes, error, layout, onEnd, onBack }: AgentPassesViewProps) {
  const theme = useTheme();
  const items = passes ?? [];
  const listRows = Math.max(1, layout.rows - 3);
  const list = useListNavigation({ items, pageSize: listRows });

  useKeyboard((key) => {
    if (key.name === "escape" || key.name === "p") onBack();
    else if (key.name === "x") {
      const pass = items[list.selectedIndex];
      if (pass) onEnd(pass.id);
    } else if (key.name === "k" || key.name === "up") list.moveUp();
    else if (key.name === "j" || key.name === "down") list.moveDown();
  });

  const column = (text: string, width: number) => clip(text, width - 2).padEnd(width);
  const row = (pass: AgentPass): RowContent => ({
    left: [
      { text: column(passTimeLeft(pass), TIME_WIDTH) },
      { text: column(passRuns(pass), RUNS_WIDTH) },
      { text: column(passEntries(pass), ENTRIES_WIDTH), tone: "muted" },
      { text: column(passEnvironments(pass), ENVIRONMENT_WIDTH), tone: "muted" },
      { text: passKeys(pass) },
    ],
  });
  const line = (text: string, color = theme.muted) => (
    <box height={1} paddingLeft={1}>
      <text fg={color} wrapMode="none">
        {clip(text, layout.inner - 2)}
      </text>
    </box>
  );

  return (
    <Dialog
      title="Job passes"
      layout={layout}
      hints={[
        ...(items.length > 0 ? [{ key: "x", label: "end pass" }] : []),
        { key: "p", label: "agent runs" },
      ]}
    >
      {passes !== null && items.length === 0 ? (
        line(error ?? "No agent has a job pass now.", error ? theme.error : undefined)
      ) : (
        <>
          {line(
            column("Time left", TIME_WIDTH) +
              column("Runs left", RUNS_WIDTH) +
              column("Entries", ENTRIES_WIDTH) +
              column("Environment", ENVIRONMENT_WIDTH) +
              "Keys",
          )}
          {passes === null && !error ? (
            <SkeletonRows rows={1} width={layout.inner} />
          ) : (
            <ScrollList
              items={items}
              selectedIndex={list.selectedIndex}
              offset={list.scrollOffset}
              width={layout.inner}
              height={Math.min(listRows, items.length)}
              row={row}
              itemKey={(pass) => pass.id}
            />
          )}
          {error && (
            <>
              <box height={1} />
              {line(error, theme.error)}
            </>
          )}
        </>
      )}
    </Dialog>
  );
}
