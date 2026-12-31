/** @jsxImportSource @opentui/react */
import { useKeyboard } from "@opentui/react";
import { useCopySecret } from "../../hooks/useCopySecret";
import { useNewRecoveryCode } from "../../hooks/useNewRecoveryCode";
import {
  NewRecoveryCode,
  newRecoveryCodeHints,
  newRecoveryCodeRows,
} from "../recovery/NewRecoveryCode";
import { useAuthLayout } from "./AuthFrame";
import { AuthStep, stepHeadRows } from "./AuthStep";

const SKIP_NOTE =
  "If you skip this and forget your master password, nobody can open your secrets. You can make a code later on the home screen.";

/** The last step of the setup: a recovery code, which the person can leave for later. */
export function SaveRecoveryCodeStep({
  disabled,
  onSaved,
  onSkip,
}: {
  disabled: boolean;
  onSaved: () => void;
  onSkip: () => void;
}) {
  const layout = useAuthLayout();
  const { width, bodyHeight } = layout;
  const copySecret = useCopySecret();
  const state = useNewRecoveryCode({ onSaved, justUnlocked: true });
  const { step } = state;
  const canSkip = step === "making" || step === "show" || step === "failed";

  useKeyboard((key) => {
    if (!disabled && canSkip && key.name === "s" && !key.ctrl && !key.meta) onSkip();
  });

  return (
    <AuthStep
      layout={layout}
      title="Save your recovery code"
      rows={newRecoveryCodeRows(width, { note: SKIP_NOTE })}
      hints={newRecoveryCodeHints(step, { key: "s", label: "skip" })}
      busy={step === "saving"}
    >
      <NewRecoveryCode
        state={state}
        width={width}
        rows={bodyHeight - stepHeadRows(undefined, width)}
        disabled={disabled}
        note={SKIP_NOTE}
        onCopy={(code) => void copySecret(code, "the recovery code")}
      />
    </AuthStep>
  );
}
