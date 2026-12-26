/** @jsxImportSource @opentui/react */
import type { ReactNode } from "react";
import { useTheme } from "../../theme/context";
import type { Tone } from "../../theme/types";
import type { Hint } from "../ui/Hints";
import { ListHead, SkeletonRows } from "../ui/List";
import { Logo } from "../ui/Logo";
import { clip } from "../ui/segments";
import { Shell, useShellLayout } from "../ui/Shell";

const COLUMN = 72;
/** Rows over the list: a gap, the logo and two more gaps. */
const LOGO_ROWS = 6;
/** A terminal shorter than this gives the logo's rows to the list. */
const LOGO_MIN_HEIGHT = 24;
const SKELETON_ROWS = 5;

/** The column of the home screen and the rows its list gets. */
export function useHomeLayout() {
  const { bodyWidth, bodyHeight, height } = useShellLayout();
  const showLogo = height >= LOGO_MIN_HEIGHT;
  return {
    width: Math.min(COLUMN, bodyWidth),
    showLogo,
    // The line over the list takes one row.
    listHeight: Math.max(1, bodyHeight - (showLogo ? LOGO_ROWS : 0) - 1),
  };
}

export type HomeLayout = ReturnType<typeof useHomeLayout>;

interface HomeFrameProps {
  /** What `useHomeLayout` gave the screen. The frame does not measure the terminal again. */
  layout: HomeLayout;
  /** The line over the list: its head, or the filter while there is one. */
  head: ReactNode;
  hints?: Hint[];
  notice?: { text: string; tone?: Tone } | null;
  palette?: boolean;
  children: ReactNode;
}

/** The home screen without its data: the logo over one centered column. */
export function HomeFrame({ layout, head, hints, notice, palette, children }: HomeFrameProps) {
  return (
    <Shell
      breadcrumb={layout.showLogo ? undefined : []}
      hints={hints}
      notice={notice}
      palette={palette}
    >
      <box flexGrow={1} alignItems="center">
        <box width={layout.width} flexDirection="column">
          {layout.showLogo && (
            <>
              <box height={1} />
              <box paddingLeft={1}>
                <Logo />
              </box>
              <box height={2} />
            </>
          )}
          {head}
          {children}
        </box>
      </box>
    </Shell>
  );
}

/** One sentence where the rows of the list would be. */
export function HomeSentence({
  text,
  width,
  tone = "muted",
}: {
  text: string;
  width: number;
  tone?: Tone;
}) {
  const theme = useTheme();
  return (
    <box width={width} height={1} paddingLeft={1} paddingRight={1}>
      <text fg={theme[tone]} wrapMode="none">
        {clip(text, width - 2)}
      </text>
    </box>
  );
}

/** The skeleton for a screen that has measured the terminal already. */
export function HomeSkeletonFrame({ layout }: { layout: HomeLayout }) {
  return (
    <HomeFrame
      layout={layout}
      head={<ListHead label="Projects" width={layout.width} />}
      palette={false}
    >
      <SkeletonRows rows={Math.min(SKELETON_ROWS, layout.listHeight)} width={layout.width} />
    </HomeFrame>
  );
}

/** The home screen while the account and its projects are on the way. */
export function HomeSkeleton() {
  return <HomeSkeletonFrame layout={useHomeLayout()} />;
}
