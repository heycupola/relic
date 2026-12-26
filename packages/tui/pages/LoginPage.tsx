/** @jsxImportSource @opentui/react */
import { useKeyboard, useRenderer } from "@opentui/react";
import { createLogger, trackEvent } from "@repo/logger";
import { useRef, useState } from "react";
import { AuthFrame, useAuthLayout } from "../components/auth/AuthFrame";
import { LoginButton } from "../components/shared/LoginButton";
import { wrapText } from "../components/ui/DialogConfirm";
import { Logo, MARK, MARK_LARGE } from "../components/ui/Logo";
import { clip } from "../components/ui/segments";
import { type DeviceAuthStatus, useDeviceAuth } from "../convex/hooks/useDeviceAuth";
import { type DotState, useDots } from "../hooks/useDots";
import { useTheme } from "../theme/context";
import { DOT_CROSS } from "../utils/dots";
import { openUrl } from "../utils/ui";

const logger = createLogger("tui");

const TAGLINE = "Secrets for your code, not your prompts.";
// The drawing in front of the state and the space after it.
const STATE_INDENT = 4;
// A gap, the sentence, the code, the address, a gap, the state and its reason.
// They are kept free from the start, so the login fills them in without moving anything.
const ADDRESS_ROWS = 2;
const REASON_ROWS = 2;
const LOGIN_ROWS = 5 + ADDRESS_ROWS + REASON_ROWS;
// The dots of every state are the ones for waiting on an answer.
const DOT_MESSAGE = "waiting for the server";

interface LoginPageProps {
  onLogin: () => Promise<void>;
}

interface LoginState {
  kind: "idle" | "waiting" | "done" | "failed";
  text: string;
  /** What the server or the network said, when the state alone does not tell. */
  reason?: string;
}

/**
 * A login has failed when its status says so. An error alone does not: a login stopped with esc
 * ends with an error of its own, and that one can arrive after the next login has started.
 */
function loginState(
  started: boolean,
  status: DeviceAuthStatus | "idle",
  hasCode: boolean,
  error: Error | null,
): LoginState {
  if (!started) return { kind: "idle", text: "" };
  switch (status) {
    case "approved":
      return { kind: "done", text: "Logged in" };
    case "denied":
      return { kind: "failed", text: "The request was denied" };
    case "expired":
      return { kind: "failed", text: "The code expired" };
    case "error":
      return {
        kind: "failed",
        text: "Something went wrong",
        reason: error?.message,
      };
  }
  if (!hasCode) return { kind: "waiting", text: "Asking the server for a code" };
  return { kind: "waiting", text: "Waiting for you to approve it in the browser" };
}

const DOT_STATES: Record<LoginState["kind"], DotState> = {
  idle: "off",
  waiting: "running",
  done: "done",
  failed: "off",
};

function formatCode(code: string): string {
  return code.length === 8 && !code.includes("-") ? `${code.slice(0, 4)}-${code.slice(4)}` : code;
}

export function LoginPage({ onLogin }: LoginPageProps) {
  const theme = useTheme();
  const renderer = useRenderer();
  const layout = useAuthLayout();
  const { width, bodyHeight } = layout;
  const [started, setStarted] = useState(false);

  const { status, userCode, verificationUri, error, startAuth, cancel } = useDeviceAuth({
    onSuccess: () => {
      trackEvent("tui_login_completed", { success: true });
      setTimeout(() => {
        onLogin().catch((err: unknown) => {
          logger.error("Failed to finish login:", err);
        });
      }, 500);
    },
    onError: (err) => {
      logger.error("Device auth error:", err);
      trackEvent("tui_login_completed", { success: false });
    },
  });

  const state = loginState(started, status, userCode !== null, error);
  const failed = state.kind === "failed";

  // One login at a time: a second enter must not ask for a second code.
  const attempt = useRef(0);
  const asking = useRef(false);

  const cancelLogin = () => {
    attempt.current += 1;
    asking.current = false;
    cancel();
    setStarted(false);
  };

  const startLogin = async () => {
    if (asking.current) return;
    asking.current = true;
    attempt.current += 1;
    const mine = attempt.current;
    setStarted(true);
    trackEvent("tui_login_started");
    try {
      await startAuth();
    } catch (err) {
      logger.error("Failed to start auth:", err);
      trackEvent("tui_login_completed", { success: false });
    } finally {
      if (attempt.current === mine) asking.current = false;
    }
  };

  useKeyboard((key) => {
    if (!started) {
      if (key.name === "return") void startLogin();
      else if (key.name === "q") renderer.destroy();
      return;
    }
    if (key.name === "escape") {
      cancelLogin();
    } else if (key.name === "return" && failed) {
      // The code of a failed login is dead, so enter asks for a new one.
      cancel();
      void startLogin();
    } else if (key.name === "return" && verificationUri) {
      void openUrl(verificationUri);
    }
  });

  const dots = useDots(DOT_MESSAGE, DOT_STATES[state.kind]);
  const glyph = failed ? DOT_CROSS : dots;
  const reason = state.reason ? wrapText(state.reason, width - STATE_INDENT) : [];
  // What a failed login leaves behind cannot be used any more.
  const code = failed ? null : userCode;
  const address = failed ? null : verificationUri;

  // The large mark needs a tall terminal; a short one gets the small mark, then none.
  const tall = MARK_LARGE.length + 2 + 1 + 2 + 1 + LOGIN_ROWS;
  const short = MARK.length + 1 + 1 + 1 + 1 + LOGIN_ROWS;
  const logo = bodyHeight >= tall ? "large" : bodyHeight >= short ? "small" : "none";
  const gap = logo === "large" ? 2 : 1;
  const rows = logo === "large" ? tall : logo === "small" ? short : 1 + gap + 1 + LOGIN_ROWS;

  return (
    <AuthFrame
      layout={layout}
      rows={rows}
      named={logo === "none"}
      hints={
        !started
          ? [
              { key: "enter", label: "log in" },
              { key: "q", label: "quit" },
            ]
          : failed
            ? [
                { key: "enter", label: "log in again" },
                { key: "esc", label: "cancel" },
              ]
            : [
                { key: "enter", label: "open link", disabled: !address },
                { key: "esc", label: "cancel" },
              ]
      }
    >
      {logo !== "none" && (
        <>
          <Logo large={logo === "large"} />
          <box height={gap} />
        </>
      )}
      <box height={1}>
        <text fg={theme.muted} wrapMode="none">
          {clip(TAGLINE, width)}
        </text>
      </box>
      <box height={gap} />
      <LoginButton label="Log in with your browser" width={width} pressed={started && !failed} />

      <box height={1} />
      <box height={1}>
        {started && code && (
          <text fg={theme.muted} wrapMode="none">
            {clip("Check that your browser shows this code.", width)}
          </text>
        )}
      </box>
      <box height={1}>
        {started && code && (
          <text wrapMode="none">
            <span fg={theme.muted}>Code </span>
            <span fg={theme.text}>
              <b>{formatCode(code)}</b>
            </span>
          </text>
        )}
      </box>
      <box height={ADDRESS_ROWS} width={width}>
        {started && address && (
          <text fg={theme.info} wrapMode="char">
            {clip(address, width * ADDRESS_ROWS)}
          </text>
        )}
      </box>
      <box height={1} />
      <box height={1}>
        {state.kind !== "idle" && (
          <text wrapMode="none">
            <span fg={failed ? theme.error : theme.accent}>{glyph}</span>
            <span fg={theme.text}> {clip(state.text, width - STATE_INDENT)}</span>
          </text>
        )}
      </box>
      <box height={REASON_ROWS} paddingLeft={STATE_INDENT} flexDirection="column">
        {reason.slice(0, REASON_ROWS).map((line, row) => (
          <text key={`${row}-${line}`} fg={theme.muted} wrapMode="none">
            {clip(
              row === REASON_ROWS - 1 && reason.length > REASON_ROWS ? `${line} …` : line,
              width - STATE_INDENT,
            )}
          </text>
        ))}
      </box>
    </AuthFrame>
  );
}
