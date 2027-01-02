/** @jsxImportSource @opentui/react */
import type { ReactNode } from "react";
import { useTheme } from "../../theme/context";
import { wrapText } from "../ui/DialogConfirm";
import type { Hint } from "../ui/Hints";
import { AuthFrame, type AuthLayout } from "./AuthFrame";

const LOG_OUT: Hint = { key: "ctrl+l", label: "log out" };

/** Rows over the content of a step: the title, a gap, and the sentence with a gap under it. */
export function stepHeadRows(about: string | undefined, width: number): number {
  return 2 + (about ? wrapText(about, width).length + 1 : 0);
}

interface AuthStepProps {
  layout: AuthLayout;
  title: string;
  about?: string;
  /** Rows of the content, at its largest. */
  rows: number;
  hints: Hint[];
  /** Work is going on, so no key does anything. */
  busy?: boolean;
  children: ReactNode;
}

/** One step on the way to the projects: a title, what it is about, and what to do. */
export function AuthStep({
  layout,
  title,
  about,
  rows,
  hints,
  busy = false,
  children,
}: AuthStepProps) {
  const theme = useTheme();
  const { width } = layout;
  // The way out comes third at the latest, so a narrow terminal drops the keys of the fields first.
  const allHints = [...hints.slice(0, 2), LOG_OUT, ...hints.slice(2)];
  return (
    <AuthFrame
      layout={layout}
      rows={stepHeadRows(about, width) + rows}
      hints={busy ? allHints.map((hint) => ({ ...hint, disabled: true })) : allHints}
    >
      <box height={1}>
        <text fg={theme.text} wrapMode="none">
          <b>{title}</b>
        </text>
      </box>
      <box height={1} />
      {about &&
        wrapText(about, width).map((line) => (
          <box key={line} height={1}>
            <text fg={theme.muted} wrapMode="none">
              {line}
            </text>
          </box>
        ))}
      {about && <box height={1} />}
      {children}
    </AuthFrame>
  );
}
