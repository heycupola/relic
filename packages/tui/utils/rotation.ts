import {
  formatRotationAge,
  getRotationState,
  isValidRotationDays,
  MAX_ROTATION_DAYS,
  type RotationStatus,
  resolveRotationPolicy,
} from "@repo/backend";
import type { Tone } from "../theme/types";

/** How old a secret's value is and, when its policy says so, that it has to be rotated. */
export interface RotationBadge {
  /** The age of the value, such as "12d". */
  text: string;
  /** The word beside the age for a secret that needs attention. A secret in order has none. */
  label: "overdue" | "due soon" | null;
  /** The role of the label's color. */
  tone: Tone;
  status: RotationStatus;
}

const CLEAR_POLICY_INPUTS = new Set(["0", "off", "none", "clear"]);

export const POLICY_INPUT_MAX_LENGTH = String(MAX_ROTATION_DAYS).length;

export function getSecretRotationBadge(
  secret: { valueChangedAt?: number; rotateEveryDays?: number },
  environmentRotateEveryDays: number | undefined,
  now = Date.now(),
): RotationBadge | null {
  if (secret.valueChangedAt === undefined) return null;

  const state = getRotationState({
    valueChangedAt: secret.valueChangedAt,
    policy: resolveRotationPolicy(secret.rotateEveryDays, environmentRotateEveryDays),
    now,
  });
  const text = formatRotationAge(state.ageDays);

  switch (state.status) {
    case "overdue":
      return { text, label: "overdue", tone: "error", status: state.status };
    case "due_soon":
      return { text, label: "due soon", tone: "warning", status: state.status };
    default:
      return { text, label: null, tone: "muted", status: state.status };
  }
}

/** A rotation policy as a list shows it: the days between rotations. */
export function formatPolicyLabel(rotateEveryDays: number | undefined): string | null {
  return rotateEveryDays === undefined ? null : `${rotateEveryDays}d`;
}

export function parsePolicyInput(
  input: string,
): { ok: true; rotateEveryDays: number | null } | { ok: false; error: string } {
  const value = input.trim().toLowerCase();
  if (CLEAR_POLICY_INPUTS.has(value)) return { ok: true, rotateEveryDays: null };

  const days = /^\d+$/.test(value) ? Number(value) : Number.NaN;
  if (!isValidRotationDays(days)) {
    return { ok: false, error: `1-${MAX_ROTATION_DAYS} days, or 0 to clear` };
  }
  return { ok: true, rotateEveryDays: days };
}
