/** @jsxImportSource @opentui/react */
import { useKeyboard } from "@opentui/react";
import type { AccountCopy, RecoveryCopies } from "@repo/auth";
import { useState } from "react";
import { useCopySecret } from "../../hooks/useCopySecret";
import { useNewRecoveryCode } from "../../hooks/useNewRecoveryCode";
import { useRecoveryCodeEntry } from "../../hooks/useRecoveryCodeEntry";
import { useRemoveRecoveryCode } from "../../hooks/useRemoveRecoveryCode";
import { useTaskQueue } from "../../hooks/useTaskQueue";
import { useTheme } from "../../theme/context";
import { formatHistoryTime } from "../../utils/history";
import { fitLines } from "../modals/lines";
import {
  NewRecoveryCode,
  newRecoveryCodeHints,
  newRecoveryCodeRows,
} from "../recovery/NewRecoveryCode";
import { Dialog, type DialogLayout, useDialogLayout } from "../ui/Dialog";
import { wrapText } from "../ui/DialogConfirm";
import { Field } from "../ui/Field";
import { Row } from "../ui/List";
import type { Seg } from "../ui/segments";

const TITLE = "Recovery code";
const NONE =
  "Without one, nobody can open your secrets if you forget your master password and lose your unlocked devices.";
const CHECK = "Type the code you saved. Checking does not use it up.";
const RESULT_ROWS = 2;
const REMOVE_ERROR_ROWS = 3;

interface RecoveryDialogProps {
  /** Null while they are loading. */
  copies: RecoveryCopies | null;
  /** They could not be loaded. */
  failed: boolean;
  onClose: () => void;
}

type View = "menu" | "new" | "check" | "remove";

function Muted({ text, width }: { text: string; width: number }) {
  const theme = useTheme();
  return wrapText(text, width).map((line, index) => (
    <text key={index} fg={theme.muted} wrapMode="none">
      {line}
    </text>
  ));
}

function NewCode({
  layout,
  replaces,
  onSaved,
  onBack,
}: {
  layout: DialogLayout;
  replaces: boolean;
  onSaved: () => void;
  onBack: () => void;
}) {
  const copySecret = useCopySecret();
  const state = useNewRecoveryCode({ onSaved });

  useKeyboard((key) => {
    // In the confirmation esc shows the code again.
    if (key.name === "escape" && state.step !== "confirm" && state.step !== "saving") onBack();
  });

  return (
    <Dialog
      title={TITLE}
      aside=""
      layout={layout}
      hints={newRecoveryCodeHints(state.step, { key: "esc", label: "cancel" })}
    >
      <NewRecoveryCode
        state={state}
        width={layout.inner}
        rows={layout.rows}
        replaces={replaces}
        onCopy={(code) => void copySecret(code, "the recovery code")}
      />
    </Dialog>
  );
}

function CheckCode({ layout, onBack }: { layout: DialogLayout; onBack: () => void }) {
  const theme = useTheme();
  const [isValid, setIsValid] = useState(false);
  const { check, isChecking, error, clearError } = useRecoveryCodeEntry(() => setIsValid(true));
  const [hidden, setHidden] = useState(false);

  useKeyboard((key) => {
    if (key.ctrl && key.name === "v") setHidden((value) => !value);
  });

  const result = isValid ? "This is your current recovery code." : error;
  return (
    <Dialog
      title="Check a saved code"
      aside=""
      layout={layout}
      hints={[
        { key: "enter", label: "check", disabled: isChecking },
        { key: "ctrl+v", label: hidden ? "show" : "hide" },
        { key: "esc", label: "back" },
      ]}
    >
      <Muted text={CHECK} width={layout.inner} />
      <box height={1} />
      <Field
        width={layout.inner}
        maxLength={80}
        masked
        reveal={!hidden}
        focused={!isChecking}
        resubmit
        onChange={() => {
          setIsValid(false);
          clearError();
        }}
        onSubmit={(code) => void check(code)}
        onCancel={onBack}
      />
      {result &&
        fitLines(wrapText(result, layout.inner), RESULT_ROWS, layout.inner).map((line, row) => (
          <text key={row} fg={isValid ? theme.success : theme.error} wrapMode="none">
            {line}
          </text>
        ))}
    </Dialog>
  );
}

function RemoveCode({
  layout,
  code,
  passkeys,
  onRemoved,
  onBack,
}: {
  layout: DialogLayout;
  code: AccountCopy;
  passkeys: number;
  onRemoved: () => void;
  onBack: () => void;
}) {
  const theme = useTheme();
  const { remove, isRemoving, error } = useRemoveRecoveryCode(onRemoved);

  useKeyboard((key) => {
    if (isRemoving || key.ctrl || key.meta) return;
    if (key.name === "y") void remove(code);
    else if (key.name === "n" || key.name === "escape") onBack();
  });

  const ways = passkeys > 0 ? "your master password and your passkeys" : "your master password";
  return (
    <Dialog
      title="Remove the recovery code?"
      aside=""
      layout={layout}
      hints={[
        { key: "y", label: "remove", disabled: isRemoving },
        { key: "n", label: "cancel", disabled: isRemoving },
      ]}
    >
      <Muted
        text={`After this, only ${ways} can open your secrets on a new device.`}
        width={layout.inner}
      />
      <box height={1} />
      {error &&
        fitLines(wrapText(error, layout.inner), REMOVE_ERROR_ROWS, layout.inner).map(
          (line, row) => (
            <text key={row} fg={theme.error} wrapMode="none">
              {line}
            </text>
          ),
        )}
    </Dialog>
  );
}

function codeState(copies: RecoveryCopies | null, failed: boolean): Seg {
  if (failed) return { text: "could not be loaded", tone: "error" };
  if (!copies) return { text: "loading", tone: "muted" };
  if (!copies.recoveryCode) return { text: "none", tone: "warning" };
  return { text: `made ${formatHistoryTime(copies.recoveryCode.createdAt)}`, tone: "muted" };
}

/** What opens the account besides its master password, and a new recovery code or a check of one. */
export function RecoveryDialog({ copies, failed, onClose }: RecoveryDialogProps) {
  const { showSuccess } = useTaskQueue();
  const probe = useDialogLayout({ rows: 1 });
  const layout = useDialogLayout({ rows: newRecoveryCodeRows(probe.inner, { replaces: true }) });
  const [view, setView] = useState<View>("menu");
  const [selected, setSelected] = useState(0);
  // The one the question is about. The live list can change under it.
  const [removing, setRemoving] = useState<AccountCopy | null>(null);
  // A new code can replace one that is not known here yet, so it is said unless there is none.
  const hasCode = copies?.recoveryCode !== null;

  const actions: { view: View; title: string; disabled?: boolean }[] =
    hasCode && copies
      ? [
          { view: "check", title: "Check a saved code" },
          { view: "new", title: "Replace the code" },
          { view: "remove", title: "Remove the code" },
        ]
      : [{ view: "new", title: "Make a recovery code", disabled: !copies }];
  const current = Math.min(selected, actions.length - 1);

  useKeyboard((key) => {
    if (view !== "menu") return;
    if (key.name === "escape") onClose();
    else if (key.name === "up" || key.name === "k") setSelected(Math.max(0, current - 1));
    else if (key.name === "down" || key.name === "j") {
      setSelected(Math.min(actions.length - 1, current + 1));
    } else if (key.name === "return") {
      const action = actions[current];
      if (!action || action.disabled) return;
      if (action.view === "remove") setRemoving(copies?.recoveryCode ?? null);
      setView(action.view);
    }
  });

  if (view === "new") {
    return (
      <NewCode
        layout={layout}
        replaces={hasCode}
        onSaved={() => {
          onClose();
          showSuccess(
            hasCode ? "Recovery code saved. The older one no longer works" : "Recovery code saved",
          );
        }}
        onBack={() => setView("menu")}
      />
    );
  }
  if (view === "remove" && removing) {
    return (
      <RemoveCode
        layout={layout}
        code={removing}
        passkeys={copies?.passkeys ?? 0}
        onRemoved={() => {
          onClose();
          showSuccess("Recovery code removed");
        }}
        onBack={() => setView("menu")}
      />
    );
  }
  if (view === "check") return <CheckCode layout={layout} onBack={() => setView("menu")} />;

  return (
    <Dialog
      title="Recovery"
      layout={layout}
      hints={[
        { key: "↑↓", label: "move" },
        { key: "enter", label: "select", disabled: !copies },
      ]}
    >
      <Row width={layout.inner} left={[{ text: TITLE }]} right={[codeState(copies, failed)]} />
      {copies && copies.passkeys > 0 && (
        <Row
          width={layout.inner}
          left={[{ text: "Passkeys that open your secrets" }]}
          right={[{ text: String(copies.passkeys), tone: "muted" }]}
        />
      )}
      <box height={1} />
      {copies && !copies.recoveryCode && copies.passkeys === 0 && (
        <box paddingLeft={1} flexDirection="column">
          <Muted text={NONE} width={layout.inner - 2} />
          <box height={1} />
        </box>
      )}
      {actions.map((action, index) => (
        <Row
          key={action.view}
          width={layout.inner}
          left={[{ text: action.title }]}
          selected={index === current}
          disabled={action.disabled}
        />
      ))}
    </Dialog>
  );
}
