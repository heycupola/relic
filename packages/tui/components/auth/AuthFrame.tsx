/** @jsxImportSource @opentui/react */
import type { ReactNode } from "react";
import type { Hint } from "../ui/Hints";
import { Shell, useShellLayout } from "../ui/Shell";

const COLUMN = 56;

/** The column of the screens before the projects, and the rows it can fill. */
export function useAuthLayout() {
  const { bodyWidth, bodyHeight } = useShellLayout();
  return { width: Math.min(COLUMN, bodyWidth), bodyHeight };
}

export type AuthLayout = ReturnType<typeof useAuthLayout>;

interface AuthFrameProps {
  /** What `useAuthLayout` gave the screen. The frame does not measure the terminal again. */
  layout: AuthLayout;
  /** Rows of what is in the column, at its largest, so it stays where it is. */
  rows: number;
  /** The header says "relic". A screen that shows the logo leaves it out. */
  named?: boolean;
  hints: Hint[];
  children: ReactNode;
}

/** One centered column for logging in and for the master password. */
export function AuthFrame({ layout, rows, named = true, hints, children }: AuthFrameProps) {
  return (
    <Shell breadcrumb={named ? [] : undefined} hints={hints} palette={false}>
      <box flexGrow={1} alignItems="center">
        <box width={layout.width} flexDirection="column">
          <box height={Math.max(0, Math.floor((layout.bodyHeight - rows) / 2))} />
          {children}
        </box>
      </box>
    </Shell>
  );
}
