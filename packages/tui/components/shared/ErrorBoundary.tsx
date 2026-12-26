/** @jsxImportSource @opentui/react */
import { useKeyboard } from "@opentui/react";
import { extractErrorMessage } from "@repo/auth";
import { createLogger } from "@repo/logger";
import { Component, type ReactNode } from "react";
import { useTheme } from "../../theme/context";
import { AuthFrame, useAuthLayout } from "../auth/AuthFrame";
import { wrapText } from "../ui/DialogConfirm";

const logger = createLogger("tui");

interface ErrorBoundaryProps {
  children: ReactNode;
  onRecover: () => void;
  onQuit: () => void;
}

interface ErrorBoundaryState {
  error: unknown;
}

const NO_ERROR: ErrorBoundaryState = { error: null };
const MAX_LINES = 6;

/** Catches render errors (e.g. a Convex query rejecting access) and offers a way home. */
export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  override state = NO_ERROR;

  static getDerivedStateFromError(error: unknown): ErrorBoundaryState {
    return { error: error ?? new Error("Unknown error") };
  }

  override componentDidCatch(error: unknown) {
    logger.error("Render error caught by boundary:", error);
  }

  private recover = () => {
    this.setState(NO_ERROR);
    this.props.onRecover();
  };

  override render() {
    if (this.state.error) {
      return (
        <ErrorScreen
          message={toFriendlyMessage(this.state.error)}
          onRecover={this.recover}
          onQuit={this.props.onQuit}
        />
      );
    }
    return this.props.children;
  }
}

function toFriendlyMessage(error: unknown): string {
  const message = extractErrorMessage(error);
  if (/restricted|archived|access|not found|unauthori[sz]ed|permission/i.test(message)) {
    return `You no longer have access to this project. ${message}`;
  }
  return message;
}

function ErrorScreen({
  message,
  onRecover,
  onQuit,
}: {
  message: string;
  onRecover: () => void;
  onQuit: () => void;
}) {
  const theme = useTheme();
  const layout = useAuthLayout();
  const lines = wrapText(message, layout.width).slice(0, MAX_LINES);

  useKeyboard((key) => {
    if (key.name === "return" || key.name === "escape" || key.name === "h") onRecover();
    else if (key.name === "q") onQuit();
  });

  return (
    <AuthFrame
      layout={layout}
      rows={2 + lines.length}
      hints={[
        { key: "enter", label: "go home" },
        { key: "q", label: "quit" },
      ]}
    >
      <box height={1}>
        <text fg={theme.error} wrapMode="none">
          <b>Something went wrong</b>
        </text>
      </box>
      <box height={1} />
      {lines.map((line, index) => (
        <box key={index} height={1}>
          <text fg={theme.muted} wrapMode="none">
            {line}
          </text>
        </box>
      ))}
    </AuthFrame>
  );
}
