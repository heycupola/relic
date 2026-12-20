import { getAuthenticatorName, passkey } from "@better-auth/passkey";
import { type AuthFunctions, createClient, type GenericCtx } from "@convex-dev/better-auth";
import { convex } from "@convex-dev/better-auth/plugins";
import { type BetterAuthOptions, betterAuth } from "better-auth";
import { APIError, createAuthMiddleware, freshSessionMiddleware } from "better-auth/api";
import { deviceAuthorization, lastLoginMethod } from "better-auth/plugins";
import { components, internal } from "./_generated/api";
import type { DataModel } from "./_generated/dataModel";
import authConfig from "./auth.config";
import authSchema from "./betterAuth/schema";
import { getSiteUrl } from "./lib/site";

const SITE_URL = getSiteUrl();
// WebAuthn runs on the public web origin, not the Convex HTTP proxy's hostname.
const relyingParty = new URL(SITE_URL);

function requireUserVerification(verified: boolean | undefined) {
  if (verified !== true) {
    throw new APIError("FORBIDDEN", {
      code: "USER_VERIFICATION_REQUIRED",
      message: "Verify your identity on your device to use a passkey.",
    });
  }
}

const authFunctions: AuthFunctions = internal.auth;

export const authComponent = createClient<DataModel, typeof authSchema>(components.betterAuth, {
  local: {
    schema: authSchema,
  },
  authFunctions,
  triggers: {
    user: {
      onCreate: async (ctx, doc) => {
        await ctx.scheduler.runAfter(0, internal.user._sendWelcomeEmail, {
          userId: doc._id,
        });
      },
    },
  },
}) as ReturnType<typeof createClient<DataModel>>;

export const { onCreate, onUpdate, onDelete } = authComponent.triggersApi();

export const createAuthOptions = (ctx: GenericCtx<DataModel>) =>
  ({
    user: {
      modelName: "user",
      additionalFields: {
        hasPro: {
          type: "boolean",
          input: false,
          required: true,
          defaultValue: false,
        },
        planDowngradedAt: {
          type: "number",
          input: false,
          required: false,
        },
        gracePeriodEmailSent: {
          type: "boolean",
          input: false,
          required: false,
        },
        accessRestrictedEmailSent: {
          type: "boolean",
          input: false,
          required: false,
        },
        publicKey: {
          type: "string",
          input: false,
          required: false,
        },
        encryptedPrivateKey: {
          type: "string",
          input: false,
          required: false,
        },
        salt: {
          type: "string",
          input: false,
          required: false,
        },
        keysUpdatedAt: {
          type: "date",
          input: false,
          required: false,
        },
        hasCompletedOnboarding: {
          type: "boolean",
          input: false,
          required: false,
          defaultValue: false,
        },
      },
    },
    baseURL: SITE_URL,
    database: authComponent.adapter(ctx),
    hooks: {
      before: createAuthMiddleware(async (request) => {
        if (
          request.path === "/passkey/delete-passkey" ||
          request.path === "/passkey/update-passkey"
        ) {
          await freshSessionMiddleware(request);
        }
        if (
          request.path === "/passkey/update-passkey" ||
          request.path === "/passkey/verify-registration"
        ) {
          const name = request.body?.name;
          if (
            name !== undefined &&
            (typeof name !== "string" || name.trim().length > 64 || /[\p{Cc}\p{Cf}]/u.test(name))
          ) {
            throw new APIError("BAD_REQUEST", {
              code: "INVALID_PASSKEY_NAME",
              message: "Invalid passkey name.",
            });
          }
        }
      }),
      after: createAuthMiddleware(async (request) => {
        // In Better Auth 1.6 the selection option applies only to registration.
        if (request.path !== "/passkey/generate-authenticate-options") return;
        const options = request.context.returned;
        if (options && typeof options === "object" && "challenge" in options) {
          return request.json({ ...options, userVerification: "required" });
        }
      }),
    },
    socialProviders: {
      google: {
        clientId: process.env.GOOGLE_CLIENT_ID as string,
        clientSecret: process.env.GOOGLE_CLIENT_SECRET as string,
        prompt: "select_account",
      },
      github: {
        clientId: process.env.GITHUB_CLIENT_ID as string,
        clientSecret: process.env.GITHUB_CLIENT_SECRET as string,
      },
    },
    plugins: [
      // Production still has EdDSA keys from before the 0.10 RS256 switch.
      // On the next token request, replace them so signing succeeds.
      convex({ authConfig, jwksRotateOnTokenGenerationError: true }),
      deviceAuthorization(),
      passkey({
        rpName: "Relic",
        rpID: relyingParty.hostname,
        origin: relyingParty.origin,
        authenticatorSelection: { residentKey: "required", userVerification: "required" },
        registration: {
          requireSession: true,
          afterVerification({ verification }) {
            requireUserVerification(verification.registrationInfo?.userVerified);
            return {
              name: getAuthenticatorName(verification.registrationInfo?.aaguid) ?? "Passkey",
            };
          },
        },
        authentication: {
          afterVerification({ verification }) {
            requireUserVerification(verification.authenticationInfo.userVerified);
          },
        },
      }),
      lastLoginMethod(),
    ],
  }) satisfies BetterAuthOptions;

export const createAuth = (ctx: GenericCtx<DataModel>) => betterAuth(createAuthOptions(ctx));
