/** @jsxImportSource @opentui/react */
import { useListNavigation } from "../../hooks/useListNavigation";
import { useKeyboard } from "@opentui/react";
import { useTheme } from "../../theme/context";
import {
  type EntryReport,
  hasSuggestion,
  type PolicySuggestionResult,
  requestCount,
  suggestionText,
} from "../../utils/policySuggestion";
import { Dialog, type DialogLayout } from "../ui/Dialog";
import { type RowContent, ScrollList, SkeletonRows } from "../ui/List";
import { clip } from "../ui/segments";

const ENTRY_WIDTH = 7;
const ENVIRONMENT_WIDTH = 20;
const REQUESTS_WIDTH = 12;

interface PolicySuggestionViewProps {
  /** Null while it is on the way. */
  result: PolicySuggestionResult | null;
  layout: DialogLayout;
  onBack: () => void;
}

/** What the agent policy allows and no agent asked for. It takes the place of the agent runs. */
export function PolicySuggestionView({ result, layout, onBack }: PolicySuggestionViewProps) {
  const theme = useTheme();
  const entries = result && "entries" in result ? result.entries : [];
  // The column heads above the list, and a blank row with the next step under it.
  const listRows = Math.max(1, layout.rows - 3);
  const list = useListNavigation({ items: entries, pageSize: listRows });

  useKeyboard((key) => {
    if (key.name === "escape" || key.name === "s") onBack();
    else if (key.name === "k" || key.name === "up") list.moveUp();
    else if (key.name === "j" || key.name === "down") list.moveDown();
  });

  const column = (text: string, width: number) => clip(text, width - 2).padEnd(width);
  const row = (entry: EntryReport): RowContent => ({
    left: [
      { text: column(String(entry.entry), ENTRY_WIDTH), tone: "muted" },
      { text: column(entry.environment, ENVIRONMENT_WIDTH) },
      { text: column(requestCount(entry), REQUESTS_WIDTH), tone: "muted" },
      { text: suggestionText(entry), tone: hasSuggestion(entry) ? undefined : "muted" },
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
      title="Smaller agent policy"
      layout={layout}
      hints={[{ key: "s", label: "agent runs" }]}
    >
      {result && "problem" in result ? (
        line(result.problem)
      ) : (
        <>
          {line(
            column("Entry", ENTRY_WIDTH) +
              column("Environment", ENVIRONMENT_WIDTH) +
              column("Requests", REQUESTS_WIDTH) +
              "Suggestion",
          )}
          {result === null ? (
            <SkeletonRows rows={Math.min(4, listRows)} width={layout.inner} />
          ) : (
            <ScrollList
              items={entries}
              selectedIndex={list.selectedIndex}
              offset={list.scrollOffset}
              width={layout.inner}
              height={Math.min(listRows, entries.length)}
              row={row}
              itemKey={(entry) => String(entry.entry)}
            />
          )}
          {entries.some(hasSuggestion) && (
            <>
              <box height={1} />
              {line("Run `relic agent suggest` in this folder to see and apply the change.")}
            </>
          )}
        </>
      )}
    </Dialog>
  );
}
