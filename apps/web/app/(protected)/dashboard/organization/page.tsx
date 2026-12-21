"use client";

import { api } from "@repo/backend";
import { useAction, useQuery } from "convex/react";
import { useEffect, useMemo, useState } from "react";
import {
  OrganizationSettings,
  type OrganizationActions,
  type ProviderInput,
  type ProviderUpdateInput,
} from "@/components/dashboard/organization-settings";
import { authClient } from "@/lib/auth";
import { trackWebEvent } from "@/lib/posthog";

function unwrap<T>(result: unknown, fallback: string): T {
  const response = result as { data?: T | null; error?: { message?: string } | null };
  if (response?.error) throw new Error(response.error.message || fallback);
  if (response?.data === null || response?.data === undefined) throw new Error(fallback);
  return response.data;
}

function buildRegisterBody(input: ProviderInput, organizationId: string) {
  if (input.type === "oidc") {
    return {
      providerId: input.providerId,
      issuer: input.issuer,
      domain: input.domain,
      organizationId,
      oidcConfig: {
        clientId: input.clientId,
        clientSecret: input.clientSecret,
        pkce: true,
        ...(input.discoveryEndpoint ? { discoveryEndpoint: input.discoveryEndpoint } : {}),
      },
    };
  }
  return {
    providerId: input.providerId,
    issuer: input.spEntityId,
    domain: input.domain,
    organizationId,
    samlConfig: {
      entryPoint: input.entryPoint ?? "",
      cert: input.cert ?? "",
      callbackUrl: input.callbackUrl,
      spMetadata: { entityID: input.spEntityId },
      ...(input.idpMetadata ? { idpMetadata: { metadata: input.idpMetadata } } : {}),
      wantAssertionsSigned: true,
      mapping: { id: "nameID", email: "email", name: "displayName" },
    },
  };
}

function buildUpdateBody(input: ProviderUpdateInput) {
  const body: Record<string, unknown> = { providerId: input.providerId };
  if (input.domain) body.domain = input.domain;
  if (input.type === "oidc") {
    if (input.issuer) body.issuer = input.issuer;
    const oidcConfig: Record<string, unknown> = {};
    if (input.clientId) oidcConfig.clientId = input.clientId;
    if (input.clientSecret) oidcConfig.clientSecret = input.clientSecret;
    if (input.discoveryEndpoint) oidcConfig.discoveryEndpoint = input.discoveryEndpoint;
    if (Object.keys(oidcConfig).length > 0) {
      oidcConfig.pkce = true;
      body.oidcConfig = oidcConfig;
    }
  } else {
    const samlConfig: Record<string, unknown> = {};
    if (input.entryPoint) samlConfig.entryPoint = input.entryPoint;
    if (input.cert) samlConfig.cert = input.cert;
    if (input.idpMetadata) samlConfig.idpMetadata = { metadata: input.idpMetadata };
    if (Object.keys(samlConfig).length > 0) body.samlConfig = samlConfig;
  }
  return body;
}

export default function OrganizationSettingsPage() {
  useEffect(() => {
    trackWebEvent("web_page_viewed", { page: "organization" });
  }, []);

  const [selectedOrganizationId, setSelectedOrganizationId] = useState<string | undefined>(
    undefined,
  );
  const settings = useQuery(
    api.organization.getOrganizationSettings,
    selectedOrganizationId ? { organizationId: selectedOrganizationId } : {},
  );
  const pending = useQuery(api.organization.listPendingKeyRotations, {});
  const verifySsoDomain = useAction(api.organization.verifySsoDomain);
  const organizationId = selectedOrganizationId ?? settings?.selected?.organization.id;

  const actions: OrganizationActions = useMemo(
    () => ({
      async createOrganization({ name, slug }) {
        const result = await authClient.organization.create({ name, slug });
        const created = unwrap<{ id?: string }>(result, "Could not create the organization.");
        if (created.id) setSelectedOrganizationId(created.id);
      },
      async registerProvider(input) {
        if (!organizationId) throw new Error("Select an organization first.");
        const result = await authClient.sso.register(
          buildRegisterBody(input, organizationId) as never,
        );
        unwrap(result, "Could not add the identity provider.");
      },
      async updateProvider(input) {
        const result = await authClient.sso.updateProvider(buildUpdateBody(input) as never);
        unwrap(result, "Could not update the identity provider.");
      },
      async deleteProvider(providerId) {
        const result = await authClient.sso.deleteProvider({ providerId });
        unwrap(result, "Could not remove the identity provider.");
      },
      async requestDomainVerification(providerId) {
        const result = await authClient.sso.requestDomainVerification({ providerId });
        unwrap(result, "Could not create a verification token.");
      },
      async verifyDomain(providerId) {
        await verifySsoDomain({ providerId });
      },
      async generateScimToken(providerId) {
        if (!organizationId) throw new Error("Select an organization first.");
        const result = await authClient.scim.generateToken({ providerId, organizationId });
        const data = unwrap<{ scimToken: string }>(result, "Could not generate a SCIM token.");
        return { scimToken: data.scimToken };
      },
      async deleteScimConnection(providerId) {
        const result = await authClient.scim.deleteProviderConnection({ providerId });
        unwrap(result, "Could not revoke the SCIM token.");
      },
      async removeMember(member) {
        if (!organizationId) throw new Error("Select an organization first.");
        const result = await authClient.organization.removeMember({
          memberIdOrEmail: member.email,
          organizationId,
        });
        unwrap(result, "Could not remove the member.");
      },
    }),
    [organizationId, verifySsoDomain],
  );

  return (
    <OrganizationSettings
      data={settings}
      pendingRotations={pending?.rotations ?? []}
      isLoading={settings === undefined}
      selectedOrganizationId={selectedOrganizationId}
      onSelectOrganization={setSelectedOrganizationId}
      actions={actions}
    />
  );
}
