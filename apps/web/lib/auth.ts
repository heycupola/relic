import { passkeyClient } from "@better-auth/passkey/client";
import { scimClient } from "@better-auth/scim/client";
import { ssoClient } from "@better-auth/sso/client";
import { convexClient } from "@convex-dev/better-auth/client/plugins";
import { lastLoginMethodClient, organizationClient } from "better-auth/client/plugins";
import { createAuthClient } from "better-auth/react";

/** The backend does not run the SSO plugin yet; see packages/backend/convex/auth.ts. */
export const ssoEnabled = false;

export const authClient = createAuthClient({
  plugins: [
    convexClient(),
    passkeyClient(),
    lastLoginMethodClient(),
    organizationClient(),
    ssoClient({ domainVerification: { enabled: true } }),
    scimClient(),
  ],
});
