import { defineSchema } from "convex/server";
import { tables } from "./generatedSchema";

const schema = defineSchema({
  ...tables,
  user: tables.user
    .index("by_email", ["email"])
    .index("by_planDowngradedAt", ["planDowngradedAt"])
    .index("by_hasPro", ["hasPro"]),
  passkey: tables.passkey.index("credentialID", ["credentialID"]),
  // generatedSchema already indexes deviceCode and userCode; Convex rejects two indexes on the same fields.
  deviceCode: tables.deviceCode.index("by_userId", ["userId"]).index("by_expiresAt", ["expiresAt"]),
  member: tables.member
    .index("by_organization_user", ["organizationId", "userId"])
    .index("by_user_organization", ["userId", "organizationId"]),
  invitation: tables.invitation
    .index("by_email_organization_status", ["email", "organizationId", "status"])
    .index("by_organization_status", ["organizationId", "status"]),
  ssoProvider: tables.ssoProvider
    .index("by_organization", ["organizationId"])
    .index("by_domain", ["domain"])
    .index("by_domain_verified", ["domainVerified"]),
  // generatedSchema already indexes scimToken; Convex rejects two indexes on the same fields.
  scimProvider: tables.scimProvider.index("by_organization_provider", [
    "organizationId",
    "providerId",
  ]),
});

export default schema;
