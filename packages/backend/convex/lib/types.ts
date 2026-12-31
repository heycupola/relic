import type { ActionCtx, MutationCtx, QueryCtx } from "../_generated/server";
import type { Id as BetterAuthId } from "../betterAuth/_generated/dataModel";

type IdentityFields = {
  userId: BetterAuthId<"user">;
  email: string | undefined;
  name: string | undefined;
};

export type ProtectedQueryCtx = QueryCtx & IdentityFields;
export type ProtectedMutationCtx = MutationCtx & IdentityFields;
export type ProtectedActionCtx = ActionCtx & IdentityFields;

export enum ApiKeyScope {
  SecretsRead = "secrets.read",
  UserKeysRead = "user.keys.read",
}

const API_KEY_SCOPE_VALUES = Object.values(ApiKeyScope) as string[];

export function isValidScope(scope: string): scope is ApiKeyScope {
  return API_KEY_SCOPE_VALUES.includes(scope);
}

export function validateScopes(scopes: string[]): scopes is ApiKeyScope[] {
  return scopes.length > 0 && scopes.every(isValidScope);
}

export function hasScopes(scopes: ApiKeyScope[], required: ApiKeyScope[]): boolean {
  return required.every((r) => scopes.includes(r));
}

export enum ErrorSeverity {
  High = "high",
  Medium = "medium",
  Low = "low",
}

export enum SecretValueType {
  String = "string",
  Number = "number",
  Boolean = "boolean",
}

export enum EmailKind {
  AccessDecided = "access-decided",
  AccessRemoved = "access-removed",
  AccessRequested = "access-requested",
  AccessRestricted = "access-restricted",
  AccountDeleted = "account-deleted",
  AuditWebhookFailing = "audit-webhook-failing",
  CollaboratorAdded = "collaborator-added",
  CredentialCreated = "credential-created",
  CredentialsExpiring = "credentials-expiring",
  DeviceSignedIn = "device-signed-in",
  DeviceUnlocked = "device-unlocked",
  EnvironmentShared = "environment-shared",
  FreePlanEnding = "free-plan-ending",
  GracePeriodEnding = "grace-period-ending",
  GracePeriodStarted = "grace-period-started",
  InvitationAccepted = "invitation-accepted",
  KeyRotationNeeded = "key-rotation-needed",
  OrganizationInvitation = "organization-invitation",
  PasskeyChanged = "passkey-changed",
  PasskeyUnlockAdded = "passkey-unlock-added",
  PasswordChanged = "password-changed",
  PlanUpgraded = "plan-upgraded",
  ProjectTransferred = "project-transferred",
  ProtectedEnvironmentOverride = "protected-environment-override",
  RecoveryCodeChanged = "recovery-code-changed",
  RecoveryReminder = "recovery-reminder",
  RotationDigest = "rotation-digest",
  SetupReminder = "setup-reminder",
  TeamStarted = "team-started",
  TrialEnded = "trial-ended",
  TrialEnding = "trial-ending",
  Welcome = "welcome",
}
