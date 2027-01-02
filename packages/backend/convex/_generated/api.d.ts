/* eslint-disable */
/**
 * Generated `api` utility.
 *
 * THIS CODE IS AUTOMATICALLY GENERATED.
 *
 * To regenerate, run `npx convex dev`.
 * @module
 */

import type * as accessRequest from "../accessRequest.js";
import type * as actionLog from "../actionLog.js";
import type * as agentRun from "../agentRun.js";
import type * as apiKey from "../apiKey.js";
import type * as audit from "../audit.js";
import type * as auth from "../auth.js";
import type * as billing from "../billing.js";
import type * as crons from "../crons.js";
import type * as deviceAuth from "../deviceAuth.js";
import type * as deviceLink from "../deviceLink.js";
import type * as emails from "../emails.js";
import type * as environment from "../environment.js";
import type * as environmentShare from "../environmentShare.js";
import type * as folder from "../folder.js";
import type * as http from "../http.js";
import type * as lib_access from "../lib/access.js";
import type * as lib_accessRequestSchema from "../lib/accessRequestSchema.js";
import type * as lib_agentRun from "../lib/agentRun.js";
import type * as lib_audit from "../lib/audit.js";
import type * as lib_autumn from "../lib/autumn.js";
import type * as lib_autumnPlans from "../lib/autumnPlans.js";
import type * as lib_betterAuthStore from "../lib/betterAuthStore.js";
import type * as lib_crypto from "../lib/crypto.js";
import type * as lib_data from "../lib/data.js";
import type * as lib_deprovisioning from "../lib/deprovisioning.js";
import type * as lib_domainVerification from "../lib/domainVerification.js";
import type * as lib_emails_access from "../lib/emails/access.js";
import type * as lib_emails_account from "../lib/emails/account.js";
import type * as lib_emails_billing from "../lib/emails/billing.js";
import type * as lib_emails_data from "../lib/emails/data.js";
import type * as lib_emails_format from "../lib/emails/format.js";
import type * as lib_emails_layout from "../lib/emails/layout.js";
import type * as lib_emails_organization from "../lib/emails/organization.js";
import type * as lib_emails_render from "../lib/emails/render.js";
import type * as lib_emails_template from "../lib/emails/template.js";
import type * as lib_errors from "../lib/errors.js";
import type * as lib_helpers from "../lib/helpers.js";
import type * as lib_logger from "../lib/logger.js";
import type * as lib_middleware from "../lib/middleware.js";
import type * as lib_notify from "../lib/notify.js";
import type * as lib_oidc from "../lib/oidc.js";
import type * as lib_organizationSchema from "../lib/organizationSchema.js";
import type * as lib_organizations from "../lib/organizations.js";
import type * as lib_plans from "../lib/plans.js";
import type * as lib_previewSchema from "../lib/previewSchema.js";
import type * as lib_protectedEnvironment from "../lib/protectedEnvironment.js";
import type * as lib_push from "../lib/push.js";
import type * as lib_rateLimit from "../lib/rateLimit.js";
import type * as lib_rotation from "../lib/rotation.js";
import type * as lib_rotationData from "../lib/rotationData.js";
import type * as lib_site from "../lib/site.js";
import type * as lib_svix from "../lib/svix.js";
import type * as lib_types from "../lib/types.js";
import type * as lib_unlockMethods from "../lib/unlockMethods.js";
import type * as lib_unlockSchema from "../lib/unlockSchema.js";
import type * as lib_usage from "../lib/usage.js";
import type * as lib_usageApps from "../lib/usageApps.js";
import type * as lib_usageSchema from "../lib/usageSchema.js";
import type * as lib_vaultSchema from "../lib/vaultSchema.js";
import type * as organization from "../organization.js";
import type * as organizationBilling from "../organizationBilling.js";
import type * as organizationProject from "../organizationProject.js";
import type * as preview from "../preview.js";
import type * as project from "../project.js";
import type * as projectShare from "../projectShare.js";
import type * as rateLimiter from "../rateLimiter.js";
import type * as reminders from "../reminders.js";
import type * as resend from "../resend.js";
import type * as rotation from "../rotation.js";
import type * as secret from "../secret.js";
import type * as secretHistory from "../secretHistory.js";
import type * as serviceAccount from "../serviceAccount.js";
import type * as ssoNode from "../ssoNode.js";
import type * as timeline from "../timeline.js";
import type * as unlockMethod from "../unlockMethod.js";
import type * as usage from "../usage.js";
import type * as user from "../user.js";
import type * as userKey from "../userKey.js";
import type * as vault from "../vault.js";
import type * as webhook from "../webhook.js";

import type {
  ApiFromModules,
  FilterApi,
  FunctionReference,
} from "convex/server";

declare const fullApi: ApiFromModules<{
  accessRequest: typeof accessRequest;
  actionLog: typeof actionLog;
  agentRun: typeof agentRun;
  apiKey: typeof apiKey;
  audit: typeof audit;
  auth: typeof auth;
  billing: typeof billing;
  crons: typeof crons;
  deviceAuth: typeof deviceAuth;
  deviceLink: typeof deviceLink;
  emails: typeof emails;
  environment: typeof environment;
  environmentShare: typeof environmentShare;
  folder: typeof folder;
  http: typeof http;
  "lib/access": typeof lib_access;
  "lib/accessRequestSchema": typeof lib_accessRequestSchema;
  "lib/agentRun": typeof lib_agentRun;
  "lib/audit": typeof lib_audit;
  "lib/autumn": typeof lib_autumn;
  "lib/autumnPlans": typeof lib_autumnPlans;
  "lib/betterAuthStore": typeof lib_betterAuthStore;
  "lib/crypto": typeof lib_crypto;
  "lib/data": typeof lib_data;
  "lib/deprovisioning": typeof lib_deprovisioning;
  "lib/domainVerification": typeof lib_domainVerification;
  "lib/emails/access": typeof lib_emails_access;
  "lib/emails/account": typeof lib_emails_account;
  "lib/emails/billing": typeof lib_emails_billing;
  "lib/emails/data": typeof lib_emails_data;
  "lib/emails/format": typeof lib_emails_format;
  "lib/emails/layout": typeof lib_emails_layout;
  "lib/emails/organization": typeof lib_emails_organization;
  "lib/emails/render": typeof lib_emails_render;
  "lib/emails/template": typeof lib_emails_template;
  "lib/errors": typeof lib_errors;
  "lib/helpers": typeof lib_helpers;
  "lib/logger": typeof lib_logger;
  "lib/middleware": typeof lib_middleware;
  "lib/notify": typeof lib_notify;
  "lib/oidc": typeof lib_oidc;
  "lib/organizationSchema": typeof lib_organizationSchema;
  "lib/organizations": typeof lib_organizations;
  "lib/plans": typeof lib_plans;
  "lib/previewSchema": typeof lib_previewSchema;
  "lib/protectedEnvironment": typeof lib_protectedEnvironment;
  "lib/push": typeof lib_push;
  "lib/rateLimit": typeof lib_rateLimit;
  "lib/rotation": typeof lib_rotation;
  "lib/rotationData": typeof lib_rotationData;
  "lib/site": typeof lib_site;
  "lib/svix": typeof lib_svix;
  "lib/types": typeof lib_types;
  "lib/unlockMethods": typeof lib_unlockMethods;
  "lib/unlockSchema": typeof lib_unlockSchema;
  "lib/usage": typeof lib_usage;
  "lib/usageApps": typeof lib_usageApps;
  "lib/usageSchema": typeof lib_usageSchema;
  "lib/vaultSchema": typeof lib_vaultSchema;
  organization: typeof organization;
  organizationBilling: typeof organizationBilling;
  organizationProject: typeof organizationProject;
  preview: typeof preview;
  project: typeof project;
  projectShare: typeof projectShare;
  rateLimiter: typeof rateLimiter;
  reminders: typeof reminders;
  resend: typeof resend;
  rotation: typeof rotation;
  secret: typeof secret;
  secretHistory: typeof secretHistory;
  serviceAccount: typeof serviceAccount;
  ssoNode: typeof ssoNode;
  timeline: typeof timeline;
  unlockMethod: typeof unlockMethod;
  usage: typeof usage;
  user: typeof user;
  userKey: typeof userKey;
  vault: typeof vault;
  webhook: typeof webhook;
}>;

/**
 * A utility for referencing Convex functions in your app's public API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = api.myModule.myFunction;
 * ```
 */
export declare const api: FilterApi<
  typeof fullApi,
  FunctionReference<any, "public">
>;

/**
 * A utility for referencing Convex functions in your app's internal API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = internal.myModule.myFunction;
 * ```
 */
export declare const internal: FilterApi<
  typeof fullApi,
  FunctionReference<any, "internal">
>;

export declare const components: {
  betterAuth: import("../betterAuth/_generated/component.js").ComponentApi<"betterAuth">;
  rateLimiter: import("@convex-dev/rate-limiter/_generated/component.js").ComponentApi<"rateLimiter">;
  resend: import("@convex-dev/resend/_generated/component.js").ComponentApi<"resend">;
};
