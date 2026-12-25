/** @jsxImportSource @opentui/react */
import { useTerminalDimensions } from "@opentui/react";
import { createContext, type ReactNode, useContext } from "react";
import { useTheme } from "../../theme/context";
import type { Tone } from "../../theme/types";
import { fitHints, type Hint, Hints } from "./Hints";
import { cells, clip } from "./segments";

/** Columns kept free at the left and right edge of every screen. */
export const PAD_X = 2;

/** Who is signed in and which version runs, for the right end of the footer. */
export interface ShellInfo {
  email?: string;
  planName?: string;
  version?: string;
}

const ShellInfoContext = createContext<ShellInfo>({});

export function ShellInfoProvider({ info, children }: { info: ShellInfo; children: ReactNode }) {
  return <ShellInfoContext.Provider value={info}>{children}</ShellInfoContext.Provider>;
}

/** A word for an exception, at the right end of the header. The normal state gets none. */
export interface Badge {
  text: string;
  tone: Tone;
}

/** The size of a screen and of the body between its header and its footer. */
export function useShellLayout() {
  const { width, height } = useTerminalDimensions();
  // A short terminal gives its edge rows to the content.
  const padY = height >= 20 ? 1 : 0;
  return {
    width,
    height,
    padY,
    bodyWidth: Math.max(0, width - PAD_X * 2),
    // Header, the row under it, the row over the footer and the footer.
    bodyHeight: Math.max(1, height - padY * 2 - 4),
  };
}

const PALETTE_HINT: Hint = { key: "ctrl+p", label: "commands" };

interface ShellProps {
  /** The path after "relic". Leave it out on a screen that shows the logo itself. */
  breadcrumb?: string[];
  badges?: Badge[];
  /** One line under the header for a state the person has to know about. Its row is always kept. */
  notice?: { text: string; tone?: Tone } | null;
  hints?: Hint[];
  /** The command palette is open from this screen, so the footer says how. */
  palette?: boolean;
  children: ReactNode;
}

function Breadcrumb({ segments, room }: { segments: string[]; room: number }) {
  const theme = useTheme();
  const separators = segments.length * 3;
  const each = Math.max(6, Math.floor((room - 5 - separators) / Math.max(1, segments.length)));
  return (
    <text wrapMode="none">
      <span fg={segments.length > 0 ? theme.muted : theme.text}>
        <b>relic</b>
      </span>
      {segments.map((segment, index) => (
        <span key={`${index}:${segment}`}>
          <span fg={theme.dim}> / </span>
          <span fg={index === segments.length - 1 ? theme.text : theme.muted}>
            {clip(segment, each)}
          </span>
        </span>
      ))}
    </text>
  );
}

/**
 * The frame of every screen: where you are at the top, what you can do at the bottom, and the
 * screen itself between them. Nothing in the frame changes its place.
 */
export function Shell({
  breadcrumb,
  badges = [],
  notice,
  hints = [],
  palette = true,
  children,
}: ShellProps) {
  const theme = useTheme();
  const info = useContext(ShellInfoContext);
  const { width, height, padY, bodyWidth } = useShellLayout();

  const badgeWidth = badges.reduce((sum, badge) => sum + cells(badge.text) + 3, 0);
  const account = [info.email && clip(info.email, Math.max(8, Math.floor(bodyWidth / 3)))]
    .filter(Boolean)
    .join("");
  const accountWidth =
    cells(account) +
    (info.planName ? cells(info.planName) + 3 : 0) +
    (info.version ? cells(info.version) + 4 : 0);
  const hintRoom = Math.max(0, bodyWidth - accountWidth - (accountWidth > 0 ? 3 : 0));

  return (
    <box
      width={width}
      height={height}
      flexDirection="column"
      backgroundColor={theme.background}
      paddingTop={padY}
      paddingBottom={padY}
    >
      <box
        height={1}
        flexDirection="row"
        justifyContent="space-between"
        paddingLeft={PAD_X}
        paddingRight={PAD_X}
      >
        {breadcrumb ? (
          <Breadcrumb segments={breadcrumb} room={bodyWidth - badgeWidth} />
        ) : (
          <text> </text>
        )}
        {badges.length > 0 && (
          <text wrapMode="none">
            {badges.map((badge, index) => (
              <span key={badge.text}>
                {index > 0 && <span fg={theme.dim}> · </span>}
                <span fg={theme[badge.tone]}>{badge.text}</span>
              </span>
            ))}
          </text>
        )}
      </box>

      <box height={1} paddingLeft={PAD_X} paddingRight={PAD_X}>
        {notice && (
          <text fg={theme[notice.tone ?? "warning"]} wrapMode="none">
            {clip(notice.text, bodyWidth)}
          </text>
        )}
      </box>

      <box flexGrow={1} flexDirection="row" paddingLeft={PAD_X} paddingRight={PAD_X}>
        {children}
      </box>

      <box height={1} />
      <box
        height={1}
        flexDirection="row"
        justifyContent="space-between"
        paddingLeft={PAD_X}
        paddingRight={PAD_X}
      >
        <Hints hints={fitHints(hints, hintRoom, palette ? [PALETTE_HINT] : [])} />
        <text wrapMode="none">
          {account && <span fg={theme.muted}>{account}</span>}
          {info.planName && (
            <>
              {account && <span fg={theme.dim}> · </span>}
              <span fg={theme.accent}>{info.planName}</span>
            </>
          )}
          {info.version && (
            <>
              {(account || info.planName) && <span fg={theme.dim}> · </span>}
              <span fg={theme.dim}>v{info.version}</span>
            </>
          )}
        </text>
      </box>
    </box>
  );
}
