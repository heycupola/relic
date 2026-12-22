"use node";

// The Better Auth SSO plugin imports samlify and xml-crypto, which need Node's crypto, fs,
// and stream, so it cannot load in the default Convex runtime. http.ts sends every SSO
// request here; the rest of Better Auth keeps running in the default runtime.

import { sso } from "@better-auth/sso";
import { betterAuth } from "better-auth";
import { v } from "convex/values";
import { internalAction } from "./_generated/server";
import { createAuthOptions } from "./auth";

/** Kept separate from createAuthOptions so the generated API types don't form a cycle. */
export function ssoPlugin() {
  return sso({
    domainVerification: { enabled: true },
    organizationProvisioning: { defaultRole: "member" },
    providersLimit: 10,
    saml: {
      requireTimestamps: true,
      enableInResponseToValidation: true,
      allowIdpInitiated: true,
    },
  });
}

const serializedResponse = v.object({
  status: v.number(),
  headers: v.array(v.array(v.string())),
  body: v.string(),
});

export const handle = internalAction({
  args: {
    method: v.string(),
    url: v.string(),
    headers: v.array(v.array(v.string())),
    body: v.optional(v.string()),
  },
  returns: serializedResponse,
  handler: async (ctx, request): Promise<{ status: number; headers: string[][]; body: string }> => {
    const headers = new Headers(
      request.headers.map(([name, value]) => [name, value] as [string, string]),
    );
    // Same as the component's route handler: the web proxy passes the public host this way.
    const forwardedHost = headers.get("x-better-auth-forwarded-host");
    const forwardedProto = headers.get("x-better-auth-forwarded-proto");
    if (forwardedHost) headers.set("x-forwarded-host", forwardedHost);
    if (forwardedProto) headers.set("x-forwarded-proto", forwardedProto);
    const options = createAuthOptions(ctx);
    const auth = betterAuth({ ...options, plugins: [...options.plugins, ssoPlugin()] });
    const response = await auth.handler(
      new Request(request.url, { method: request.method, headers, body: request.body }),
    );
    // Keep each Set-Cookie separate; joining them would break the session cookies.
    const responseHeaders: string[][] = [];
    response.headers.forEach((value, name) => {
      if (name !== "set-cookie") responseHeaders.push([name, value]);
    });
    for (const cookie of response.headers.getSetCookie())
      responseHeaders.push(["set-cookie", cookie]);
    return { status: response.status, headers: responseHeaders, body: await response.text() };
  },
});
