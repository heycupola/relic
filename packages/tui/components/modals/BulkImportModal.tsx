/** @jsxImportSource @opentui/react */
import { type KeyBinding, SyntaxStyle, type TextareaRenderable } from "@opentui/core";
import { type RefObject, useEffect, useMemo } from "react";
import { useTaskQueue } from "../../hooks/useTaskQueue";
import { useTheme } from "../../theme/context";
import type { Theme } from "../../theme/types";
import type {
  BulkImportSecret,
  CollisionAction,
  CollisionInfo,
  EditorValidation,
} from "../../utils/bulkImport";
import { highlightContent, type SyntaxRole } from "../../utils/ui";
import { Dialog, DIALOG_WIDTH_LARGE, useDialogLayout } from "../ui/Dialog";
import { wrapText } from "../ui/DialogConfirm";
import type { Hint } from "../ui/Hints";
import { clip } from "../ui/segments";
import { entryLine } from "./entryLine";

interface BulkImportModalProps {
  visible: boolean;
  editorRef: RefObject<TextareaRenderable | null>;
  initialContent: string;
  content: string;
  format: "env" | "json";
  validation: EditorValidation;
  collisions: CollisionInfo[];
  /** Secrets that are left out of the text, because the editor cannot draw them safely. */
  hiddenCount?: number;
  onContentChange: () => void;
}

/** Below these the dialog gives the row of the sentence, then the row of the format, to the editor. */
const ROWS_FOR_SENTENCE = 6;
const ROWS_FOR_FORMAT = 5;

const WHERE_IT_SAVES = "Saving writes to this place only. A line you remove deletes its secret.";

/** What an empty editor says. Nothing else on the dialog says what goes in. */
const PLACEHOLDER = {
  env: "Paste a .env file, or type KEY=value",
  json: "Paste a JSON array of secrets",
} as const;

/** Merged over OpenTUI's defaults; Ctrl+A selects all like a GUI editor, so Home goes to line start. */
const EDITOR_KEY_BINDINGS: KeyBinding[] = [
  { name: "z", ctrl: true, action: "undo" },
  { name: "z", ctrl: true, shift: true, action: "redo" },
  { name: "y", ctrl: true, action: "redo" },
  { name: "a", ctrl: true, action: "select-all" },
  { name: "home", action: "line-home" },
  { name: "end", action: "line-end" },
  { name: "home", shift: true, action: "select-line-home" },
  { name: "end", shift: true, action: "select-line-end" },
];

/** The color of each part of the text in a theme, as a style the editor can apply. */
function createSyntaxStyle(theme: Theme): SyntaxStyle {
  const style = SyntaxStyle.create();
  const colors: Record<SyntaxRole, string> = { ...theme.syntax, text: theme.text };
  for (const [role, color] of Object.entries(colors)) style.registerStyle(role, { fg: color });
  return style;
}

function applyHighlights(
  editor: TextareaRenderable,
  style: SyntaxStyle,
  content: string,
  format: "env" | "json",
) {
  editor.clearAllHighlights();
  const lines = content.split("\n");
  highlightContent(content, format).forEach((parts, lineIdx) => {
    const lineLength = lines[lineIdx]?.length ?? 0;
    let start = 0;
    for (const part of parts) {
      const end = Math.min(start + part.text.length, lineLength);
      const styleId = style.getStyleId(part.role);
      if (end > start && styleId !== null) editor.addHighlight(lineIdx, { start, end, styleId });
      start = end;
    }
  });
}

function plural(count: number, word: string): string {
  return `${count} ${word}${count === 1 ? "" : "s"}`;
}

/** What is wrong with the text, with the line it is on when that can be told. */
function problemText(
  validation: EditorValidation,
  content: string,
  format: "env" | "json",
): string | null {
  const problem = validation.errors[0];
  if (!problem) return null;
  const line =
    format === "json" && problem.index !== undefined
      ? entryLine(content, problem.index)
      : problem.line;
  return line == null ? problem.message : `Line ${line}: ${problem.message}`;
}

/** The editor for the secrets of one place, as a `.env` file or as JSON. */
export function BulkImportModal({
  visible,
  editorRef,
  initialContent,
  content,
  format,
  validation,
  collisions,
  hiddenCount = 0,
  onContentChange,
}: BulkImportModalProps) {
  const theme = useTheme();
  const { isRunning } = useTaskQueue();
  // As tall as the terminal allows: the layout gives what fits.
  const layout = useDialogLayout({ width: DIALOG_WIDTH_LARGE, rows: Number.MAX_SAFE_INTEGER });
  const showsSentence = layout.rows >= ROWS_FOR_SENTENCE;
  const showsFormat = layout.rows >= ROWS_FOR_FORMAT;
  // The row under the editor for a problem is always there.
  const editorRows = Math.max(1, layout.rows - 1 - (showsSentence ? 1 : 0) - (showsFormat ? 1 : 0));

  const syntaxStyle = useMemo(() => createSyntaxStyle(theme), [theme]);
  useEffect(() => () => syntaxStyle.destroy(), [syntaxStyle]);

  useEffect(() => {
    const editor = editorRef.current;
    if (visible && editor) applyHighlights(editor, syntaxStyle, content, format);
  }, [visible, content, format, editorRef, syntaxStyle]);

  if (!visible) return null;

  const hints: Hint[] = [
    // Save does nothing while the text has a problem or no secret, and an empty text has no other form.
    // A line that can't be read would be lost in the other form.
    { key: "ctrl+s", label: "save", disabled: isRunning || !validation.valid },
    {
      key: "ctrl+t",
      label: format === "env" ? "as JSON" : "as .env",
      disabled: isRunning || content.trim() === "" || validation.hasUnreadableLine,
    },
    { key: "ctrl+z", label: "undo", disabled: isRunning },
    { key: "shift+arrows", label: "select", disabled: isRunning },
    { key: "alt+c", label: "copy", disabled: isRunning },
  ];

  const problem = problemText(validation, content, format);
  const overwrites =
    validation.valid && collisions.length > 0
      ? `Saving overwrites ${plural(collisions.length, "secret")} that ${
          collisions.length === 1 ? "was" : "were"
        } added elsewhere.`
      : null;
  const hidden =
    hiddenCount > 0
      ? `${plural(hiddenCount, "secret")} with control characters ${
          hiddenCount === 1 ? "is" : "are"
        } not shown here.`
      : null;
  const says = problem ?? overwrites ?? hidden ?? "";
  // A long problem takes the row of the sentence under it as well. Both rows are always there.
  const status = showsSentence ? wrapText(says, layout.inner) : [clip(says, layout.inner)];
  const second = status.length > 2 ? clip(status.slice(1).join(" "), layout.inner) : status[1];
  const statusColor = problem ? theme.error : theme.warning;

  return (
    <Dialog title="Edit secrets" layout={layout} hints={hints}>
      {showsFormat && (
        <box height={1}>
          <text wrapMode="none">
            <span fg={theme.text}>{format === "env" ? ".env" : "JSON"}</span>
            {validation.valid && (
              <span fg={theme.muted}> · {plural(validation.secrets.length, "secret")}</span>
            )}
          </text>
        </box>
      )}
      <box
        height={editorRows}
        width={layout.inner}
        backgroundColor={theme.element}
        paddingLeft={1}
        paddingRight={1}
      >
        <line-number fg={theme.dim} bg={theme.element} minWidth={3} paddingRight={1} flexGrow={1}>
          <textarea
            ref={editorRef}
            initialValue={initialContent}
            focused={visible && !isRunning}
            keyBindings={EDITOR_KEY_BINDINGS}
            syntaxStyle={syntaxStyle}
            onContentChange={onContentChange}
            placeholder={PLACEHOLDER[format]}
            placeholderColor={theme.dim}
            textColor={theme.text}
            focusedTextColor={theme.text}
            backgroundColor={theme.element}
            focusedBackgroundColor={theme.element}
            cursorColor={theme.text}
            selectionBg={theme.selection}
            selectionFg={theme.selectionText}
            wrapMode="word"
            flexGrow={1}
          />
        </line-number>
      </box>
      <box height={1}>
        {status[0] && (
          <text fg={statusColor} wrapMode="none">
            {status[0]}
          </text>
        )}
      </box>
      {showsSentence && (
        <box height={1}>
          <text fg={second ? statusColor : theme.muted} wrapMode="none">
            {second ?? clip(WHERE_IT_SAVES, layout.inner)}
          </text>
        </box>
      )}
    </Dialog>
  );
}

export type { BulkImportSecret, CollisionAction, CollisionInfo };
