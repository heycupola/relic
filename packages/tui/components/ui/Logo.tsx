/** @jsxImportSource @opentui/react */
import { useTheme } from "../../theme/context";

/** The Greek key of the logo: five by five squares, drawn two to a cell with half blocks. */
export const MARK = ["█▀▀▀█", "█ █ █", "▀ ▀▀▀"] as const;
/** The same squares at twice the size. */
export const MARK_LARGE = [
  "██████████",
  "██      ██",
  "██  ██  ██",
  "██  ██  ██",
  "██  ██████",
] as const;

/** The mark with the name beside it. */
export function Logo({ large = false, caption }: { large?: boolean; caption?: string }) {
  const theme = useTheme();
  const rows = large ? MARK_LARGE : MARK;
  const nameRow = large ? 2 : 1;
  return (
    <box flexDirection="column" height={rows.length}>
      {rows.map((row, index) => (
        <text key={index} wrapMode="none">
          <span fg={theme.text}>{row}</span>
          {index === nameRow && (
            <span fg={theme.text}>
              {"   "}
              <b>relic</b>
            </span>
          )}
          {caption && index === nameRow + 1 && <span fg={theme.muted}>{`   ${caption}`}</span>}
        </text>
      ))}
    </box>
  );
}
