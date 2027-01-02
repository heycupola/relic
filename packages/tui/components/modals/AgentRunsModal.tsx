/** @jsxImportSource @opentui/react */
import { useKeyboard } from "@opentui/react";
import { useState } from "react";
import { useAgentPasses } from "../../hooks/useAgentPasses";
import { useAgentRuns } from "../../hooks/useAgentRuns";
import { useListNavigation } from "../../hooks/useListNavigation";
import { usePolicySuggestion } from "../../hooks/usePolicySuggestion";
import { useTheme } from "../../theme/context";
import {
  type AgentRun,
  agentRunFailed,
  agentRunKeys,
  agentRunLocation,
  agentRunResult,
} from "../../utils/agentRuns";
import { formatHistoryTime } from "../../utils/history";
import type { PolicySuggestionResult } from "../../utils/policySuggestion";
import { Dialog, DIALOG_WIDTH_LARGE, useDialogLayout } from "../ui/Dialog";
import { type RowContent, ScrollList, SkeletonRows } from "../ui/List";
import { clip } from "../ui/segments";
import { AgentPassesView } from "./AgentPassesView";
import { PolicySuggestionView } from "./PolicySuggestionView";

const MAX_VISIBLE = 10;
const WHEN_WIDTH = 12;
const RESULT_WIDTH = 14;
const PLACE_MAX_WIDTH = 24;
const BY_MAX_WIDTH = 28;
const KEYS_MIN_WIDTH = 16;

interface AgentRunsViewProps {
  runs: AgentRun[];
  isLoading: boolean;
  error: string | null;
  /** Opens the suggestion for a smaller policy. Null where nothing can compare it. */
  onSuggest?: (() => void) | null;
  /** Opens the active job passes. Null where nobody knows them. */
  onPasses?: (() => void) | null;
  onClose: () => void;
}

/** What agents asked to run in this project, newest first. The commands are not recorded. */
export function AgentRunsView({
  runs,
  isLoading,
  error,
  onSuggest,
  onPasses,
  onClose,
}: AgentRunsViewProps) {
  const theme = useTheme();
  const hints = [
    ...(onPasses ? [{ key: "p", label: "job passes" }] : []),
    ...(onSuggest ? [{ key: "s", label: "smaller policy" }] : []),
  ];
  const layout = useAgentRunsLayout(hints.length > 0);
  const listRows = Math.max(1, layout.rows - 1);
  const list = useListNavigation({ items: runs, pageSize: listRows });

  useKeyboard((key) => {
    if (key.name === "escape") onClose();
    else if (key.name === "s") onSuggest?.();
    else if (key.name === "p") onPasses?.();
    else if (key.name === "k" || key.name === "up") list.moveUp();
    else if (key.name === "j" || key.name === "down") list.moveDown();
  });

  // A row has one cell of padding at each end.
  const room = Math.max(0, layout.inner - 2 - WHEN_WIDTH - RESULT_WIDTH);
  const placeWidth = Math.min(PLACE_MAX_WIDTH, Math.max(8, Math.floor(room / 3)));
  const byWidth = Math.min(BY_MAX_WIDTH, Math.max(0, room - placeWidth - KEYS_MIN_WIDTH - 4));
  const keysWidth = Math.max(0, room - placeWidth - byWidth - 4);

  const row = (run: AgentRun): RowContent => ({
    left: [
      { text: formatHistoryTime(run.requestedAt).padEnd(WHEN_WIDTH), tone: "muted" },
      {
        text: agentRunResult(run).padEnd(RESULT_WIDTH),
        tone: agentRunFailed(run) ? "warning" : undefined,
      },
      { text: clip(agentRunLocation(run), placeWidth).padEnd(placeWidth + 2), tone: "muted" },
      { text: clip(run.userEmail ?? "unknown", byWidth).padEnd(byWidth + 2), tone: "muted" },
      { text: clip(agentRunKeys(run), keysWidth) },
    ],
  });

  const columns = [
    "When".padEnd(WHEN_WIDTH),
    "Result".padEnd(RESULT_WIDTH),
    clip("Environment", placeWidth).padEnd(placeWidth + 2),
    clip("By", byWidth).padEnd(byWidth + 2),
    "Keys",
  ].join("");

  if (!isLoading && runs.length === 0) {
    return (
      <Dialog title="Agent runs" layout={layout} hints={hints}>
        <box height={1} paddingLeft={1}>
          <text fg={error ? theme.error : theme.muted} wrapMode="none">
            {clip(error ?? "No agent has asked to run a command yet.", layout.inner - 2)}
          </text>
        </box>
      </Dialog>
    );
  }

  return (
    <Dialog title="Agent runs" layout={layout} hints={hints}>
      <box height={1} paddingLeft={1}>
        <text fg={theme.muted} wrapMode="none">
          {clip(columns, layout.inner - 2)}
        </text>
      </box>
      {isLoading ? (
        <SkeletonRows rows={Math.min(4, listRows)} width={layout.inner} />
      ) : (
        <ScrollList
          items={runs}
          selectedIndex={list.selectedIndex}
          offset={list.scrollOffset}
          width={layout.inner}
          height={listRows}
          row={row}
          itemKey={(run) => String(run.id)}
        />
      )}
    </Dialog>
  );
}

function useAgentRunsLayout(hints: boolean) {
  return useDialogLayout({ width: DIALOG_WIDTH_LARGE, rows: 1 + MAX_VISIBLE, hints });
}

function PolicySuggestion(props: { result: PolicySuggestionResult | null; onBack: () => void }) {
  return <PolicySuggestionView {...props} layout={useAgentRunsLayout(true)} />;
}

type AgentPassesProps = Omit<Parameters<typeof AgentPassesView>[0], "layout">;

function AgentPasses(props: AgentPassesProps) {
  return <AgentPassesView {...props} layout={useAgentRunsLayout(true)} />;
}

export function AgentRunsModal({ projectId, onClose }: { projectId: string; onClose: () => void }) {
  const agentRuns = useAgentRuns(projectId);
  const { result, load } = usePolicySuggestion(projectId);
  const [isSuggesting, setIsSuggesting] = useState(false);
  const [showsPasses, setShowsPasses] = useState(false);
  const { isAvailable, passes, error, end } = useAgentPasses(projectId, showsPasses);
  if (showsPasses) {
    return (
      <AgentPasses
        passes={passes}
        error={error}
        onEnd={(id) => void end(id)}
        onBack={() => setShowsPasses(false)}
      />
    );
  }
  if (isSuggesting) {
    return <PolicySuggestion result={result} onBack={() => setIsSuggesting(false)} />;
  }
  const onSuggest = load
    ? () => {
        setIsSuggesting(true);
        void load();
      }
    : null;
  return (
    <AgentRunsView
      {...agentRuns}
      onSuggest={onSuggest}
      onPasses={isAvailable ? () => setShowsPasses(true) : null}
      onClose={onClose}
    />
  );
}
