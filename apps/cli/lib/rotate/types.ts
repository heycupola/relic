import type { PushDeps } from "../push/types";

export type RotationProviderId = "stripe" | "aws" | "postgres";

export type RotationErrorCode = "AUTH" | "USAGE" | "FAILED";

export class RotationError extends Error {
  readonly code: RotationErrorCode;
  readonly hint?: string;

  constructor(message: string, options: { code?: RotationErrorCode; hint?: string } = {}) {
    super(message);
    this.name = "RotationError";
    this.code = options.code ?? "FAILED";
    this.hint = options.hint;
  }
}

export type RotationDeps = PushDeps & {
  now?: () => number;
};

export interface RotateOptions {
  provider: string;
  environment: string;
  key: string;
  folder?: string;
  project?: string;
  yes?: boolean;
  push?: boolean;
  pushTarget?: string | string[];
  stripeKeyName?: string;
  stripeKeyId?: string;
  stripePermissions?: string;
  stripeContext?: string;
  awsUserName?: string;
  awsRegion?: string;
  postgresRole?: string;
}

export interface CreatedCredential {
  /** New credential value. Keep in memory only; never print or log. */
  value: string;
  /** Names-only description of the old credential, safe for prompts and output. */
  oldCredentialLabel: string;
  /** Names-only description of the new credential, safe for output. */
  newCredentialLabel: string;
  /** Provider-side identifier for the old credential, when one exists. */
  oldCredentialId?: string;
  /** Provider-side identifier for the new credential, when one exists. */
  newCredentialId?: string;
  /** True when the new value only becomes active during revoke (PostgreSQL). */
  pendingUntilRevoke?: boolean;
}

export interface RotationAdapter {
  readonly id: RotationProviderId;
  readonly label: string;
  /** Creates a replacement credential at the provider. Values stay in memory. */
  create(oldValue: string): Promise<CreatedCredential>;
  /** Revokes the old credential after the new one is stored, pushed, and confirmed. */
  revoke(oldValue: string, created: CreatedCredential): Promise<void>;
  /** Best-effort cleanup of a newly created credential when it could not be saved. */
  discard?(created: CreatedCredential): Promise<void>;
}

export interface RotationAdapterFactory {
  readonly id: RotationProviderId;
  readonly label: string;
  readonly aliases: string[];
  create(options: RotateOptions, deps: RotationDeps): Promise<RotationAdapter>;
}
