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
  AccessRestricted = "access-restricted",
  AccountDeleted = "account-deleted",
  CollaboratorAdded = "collaborator-added",
  FreePlanEnding = "free-plan-ending",
  GracePeriodStarted = "grace-period-started",
  OrganizationInvitation = "organization-invitation",
  PlanUpgraded = "plan-upgraded",
  ProtectedEnvironmentOverride = "protected-environment-override",
  RotationDigest = "rotation-digest",
  Welcome = "welcome",
}
