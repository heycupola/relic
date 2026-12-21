"use client";

import { cn } from "@repo/ui/lib/utils";
import {
  Building2,
  CheckCircle2,
  KeyRound,
  LoaderCircle,
  Plus,
  RefreshCw,
  ShieldCheck,
  Trash2,
  UserMinus,
} from "lucide-react";
import { type FormEvent, type ReactNode, useCallback, useState } from "react";
import { Dialog } from "@/components/dialog";
import { PageHeader } from "@/components/dashboard/page-header";
import {
  CardSkeleton,
  CopyButton,
  DashboardCard,
  EmptyState,
  StatusLabel,
  tone,
} from "@/components/dashboard/primitives";
import { ssoEnabled } from "@/lib/auth";
import { formatDate } from "@/lib/format";
import {
  dangerButton,
  focusRing,
  primaryButton,
  rowActionButton,
  rowDangerButton,
  secondaryButton,
} from "@/lib/styles";

export interface OrganizationSummary {
  id: string;
  name: string;
  slug: string;
  role: string;
  isAdmin: boolean;
}

export interface OrganizationMember {
  id: string;
  userId: string;
  email: string;
  name: string;
  role: string;
  banned: boolean;
}

export interface SsoProviderSettings {
  providerId: string;
  type: "oidc" | "saml";
  issuer: string;
  domain: string;
  domainVerified: boolean;
  organizationId: string | null;
  redirectUri: string;
  samlAcsUrl: string;
  spMetadataUrl: string;
  oidcConfig?: {
    discoveryEndpoint?: string;
    clientIdLastFour: string;
    pkce: boolean;
    authorizationEndpoint?: string;
    tokenEndpoint?: string;
    userInfoEndpoint?: string;
    jwksEndpoint?: string;
    scopes?: string[];
    tokenEndpointAuthentication?: string;
  };
  samlConfig?: {
    entryPoint?: string;
    callbackUrl?: string;
    idpInitiatedCallbackUrl?: string;
    audience?: string;
    wantAssertionsSigned?: boolean;
    authnRequestsSigned?: boolean;
    identifierFormat?: string;
    signatureAlgorithm?: string;
    digestAlgorithm?: string;
    hasIdpMetadata: boolean;
  };
  domainVerification?: { identifier: string; token: string | null } | null;
}

export interface ScimConnection {
  id: string;
  providerId: string;
}

export interface OrganizationSettingsData {
  baseUrl: string;
  scimBaseUrl: string;
  organizations: OrganizationSummary[];
  selected: null | {
    organization: { id: string; name: string; slug: string };
    role: string;
    isAdmin: boolean;
    members: OrganizationMember[];
    ssoProviders: SsoProviderSettings[];
    scimConnections: ScimConnection[];
  };
}

export interface PendingRotation {
  id: string;
  projectId: string;
  projectName: string;
  revokedUserId: string;
  revokedUserEmail: string | null;
  reason: "deprovisioned" | "deactivated";
  requestedAt: number;
}

export type ProviderInput =
  | {
      type: "oidc";
      providerId: string;
      domain: string;
      issuer: string;
      clientId: string;
      clientSecret: string;
      discoveryEndpoint?: string;
    }
  | {
      type: "saml";
      providerId: string;
      domain: string;
      issuer: string;
      spEntityId: string;
      callbackUrl: string;
      entryPoint?: string;
      cert?: string;
      idpMetadata?: string;
    };

export interface ProviderUpdateInput {
  providerId: string;
  type: "oidc" | "saml";
  domain?: string;
  issuer?: string;
  clientId?: string;
  clientSecret?: string;
  discoveryEndpoint?: string;
  entryPoint?: string;
  cert?: string;
  idpMetadata?: string;
}

export interface OrganizationActions {
  createOrganization(input: { name: string; slug: string }): Promise<void>;
  registerProvider(input: ProviderInput): Promise<void>;
  updateProvider(input: ProviderUpdateInput): Promise<void>;
  deleteProvider(providerId: string): Promise<void>;
  requestDomainVerification(providerId: string): Promise<void>;
  verifyDomain(providerId: string): Promise<void>;
  generateScimToken(providerId: string): Promise<{ scimToken: string }>;
  deleteScimConnection(providerId: string): Promise<void>;
  removeMember(member: OrganizationMember): Promise<void>;
}

interface OrganizationSettingsProps {
  data: OrganizationSettingsData | undefined;
  pendingRotations: PendingRotation[];
  isLoading: boolean;
  selectedOrganizationId: string | undefined;
  onSelectOrganization: (organizationId: string) => void;
  actions: OrganizationActions;
}

const inputClass =
  "w-full border border-border bg-background p-2.5 text-sm text-foreground placeholder:text-muted-foreground focus-visible:border-foreground focus-visible:outline-none disabled:opacity-50";
const labelClass = "block text-xs text-muted-foreground";

function errorMessage(error: unknown, fallback: string): string {
  if (error && typeof error === "object") {
    const data = (error as { data?: unknown }).data;
    if (typeof data === "string") {
      try {
        const parsed = JSON.parse(data) as { message?: unknown };
        if (typeof parsed.message === "string" && parsed.message) return parsed.message;
      } catch {
        // Fall through to the Error message.
      }
    } else if (data && typeof data === "object" && "message" in data) {
      const message = (data as { message?: unknown }).message;
      if (typeof message === "string" && message) return message;
    }
    if (error instanceof Error && error.message) return error.message;
  }
  return fallback;
}

function slugify(value: string): string {
  return value
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
}

function CopyField({ label, value }: { label: string; value: string }) {
  return (
    <div className="space-y-1">
      <p className="text-xs text-muted-foreground">{label}</p>
      <div className="flex items-center gap-2 border border-border bg-muted/20 px-2.5 py-2">
        <code className="min-w-0 flex-1 overflow-x-auto whitespace-nowrap font-mono text-xs text-foreground scrollbar-none">
          {value}
        </code>
        <CopyButton value={value} label={`Copy ${label}`} className="p-1" />
      </div>
    </div>
  );
}

function RoleBadge({ role }: { role: string }) {
  return (
    <span className="inline-flex items-center border border-border px-1.5 py-0.5 font-mono text-[10px] uppercase tracking-wide text-muted-foreground">
      {role}
    </span>
  );
}

function Field({
  label,
  htmlFor,
  hint,
  children,
}: {
  label: string;
  htmlFor?: string;
  hint?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="space-y-1">
      <label htmlFor={htmlFor} className={labelClass}>
        {label}
      </label>
      {children}
      {hint && <p className="text-[11px] text-muted-foreground text-pretty">{hint}</p>}
    </div>
  );
}

function ProviderFormDialog({
  mode,
  provider,
  baseUrl,
  onClose,
  onCreate,
  onUpdate,
}: {
  mode: "create" | "edit";
  provider?: SsoProviderSettings;
  baseUrl: string;
  onClose: () => void;
  onCreate: (input: ProviderInput) => Promise<void>;
  onUpdate: (input: ProviderUpdateInput) => Promise<void>;
}) {
  const editing = mode === "edit";
  const [type, setType] = useState<"oidc" | "saml">(provider?.type ?? "oidc");
  const [providerId, setProviderId] = useState(provider?.providerId ?? "");
  const [domain, setDomain] = useState(provider?.domain ?? "");
  const [issuer, setIssuer] = useState(provider?.type === "oidc" ? provider.issuer : "");
  const [clientId, setClientId] = useState("");
  const [clientSecret, setClientSecret] = useState("");
  const [discoveryEndpoint, setDiscoveryEndpoint] = useState(
    provider?.oidcConfig?.discoveryEndpoint ?? "",
  );
  const [entryPoint, setEntryPoint] = useState(provider?.samlConfig?.entryPoint ?? "");
  const [cert, setCert] = useState("");
  const [idpMetadata, setIdpMetadata] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const normalizedProviderId = providerId.trim().toLowerCase();
  const spEntityId =
    editing && provider
      ? provider.spMetadataUrl
      : `${baseUrl}/api/auth/sso/saml2/sp/metadata?providerId=${encodeURIComponent(normalizedProviderId || "provider")}`;
  const acsUrl =
    editing && provider
      ? provider.samlAcsUrl
      : `${baseUrl}/api/auth/sso/saml2/sp/acs/${encodeURIComponent(normalizedProviderId || "provider")}`;

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy) return;
    setError("");

    if (!normalizedProviderId || !/^[a-z0-9][a-z0-9-]*$/.test(normalizedProviderId)) {
      setError("Provider ID must use lowercase letters, numbers, and dashes.");
      return;
    }
    if (!domain.trim()) {
      setError("Enter the email domain that should use this identity provider.");
      return;
    }

    if (editing) {
      if (
        type === "oidc" &&
        !issuer.trim() &&
        !clientId.trim() &&
        !clientSecret.trim() &&
        !discoveryEndpoint.trim() &&
        !domain.trim()
      ) {
        setError("Change at least one field to update this provider.");
        return;
      }
      if (
        type === "saml" &&
        !entryPoint.trim() &&
        !cert.trim() &&
        !idpMetadata.trim() &&
        !domain.trim()
      ) {
        setError("Change at least one field to update this provider.");
        return;
      }
    }

    if (
      !editing &&
      type === "oidc" &&
      (!issuer.trim() || !clientId.trim() || !clientSecret.trim())
    ) {
      setError("Issuer URL, client ID, and client secret are required for OIDC.");
      return;
    }
    if (
      !editing &&
      type === "saml" &&
      !idpMetadata.trim() &&
      (!entryPoint.trim() || !cert.trim())
    ) {
      setError("Paste your IdP metadata XML, or enter the SSO URL and signing certificate.");
      return;
    }

    setBusy(true);
    try {
      if (editing) {
        await onUpdate({
          providerId: normalizedProviderId,
          type,
          domain: domain.trim() || undefined,
          issuer: type === "oidc" ? issuer.trim() || undefined : undefined,
          clientId: clientId.trim() || undefined,
          clientSecret: clientSecret || undefined,
          discoveryEndpoint: discoveryEndpoint.trim() || undefined,
          entryPoint: entryPoint.trim() || undefined,
          cert: cert.trim() || undefined,
          idpMetadata: idpMetadata.trim() || undefined,
        });
      } else if (type === "oidc") {
        await onCreate({
          type,
          providerId: normalizedProviderId,
          domain: domain.trim(),
          issuer: issuer.trim(),
          clientId: clientId.trim(),
          clientSecret,
          discoveryEndpoint: discoveryEndpoint.trim() || undefined,
        });
      } else {
        await onCreate({
          type,
          providerId: normalizedProviderId,
          domain: domain.trim(),
          issuer: spEntityId,
          spEntityId,
          callbackUrl: acsUrl,
          entryPoint: entryPoint.trim() || undefined,
          cert: cert.trim() || undefined,
          idpMetadata: idpMetadata.trim() || undefined,
        });
      }
      onClose();
    } catch (err) {
      setError(errorMessage(err, "Could not save the identity provider."));
      setBusy(false);
    }
  };

  return (
    <Dialog open onClose={busy ? () => {} : onClose} closeOnBackdrop={!busy}>
      <form onSubmit={handleSubmit} className="max-h-[85dvh] space-y-4 overflow-y-auto p-5">
        <div className="space-y-1">
          <h2 className="text-base font-semibold text-foreground">
            {editing ? "Edit identity provider" : "Add identity provider"}
          </h2>
          <p className="text-xs text-muted-foreground text-pretty">
            Members sign in through your IdP, then unlock their private key with their own master
            password on their device.
          </p>
        </div>

        {!editing && (
          <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="Provider type">
            {(["oidc", "saml"] as const).map((option) => (
              <button
                key={option}
                type="button"
                role="radio"
                aria-checked={type === option}
                onClick={() => setType(option)}
                className={cn(
                  "border-2 px-3 py-2 text-sm transition-colors",
                  focusRing,
                  type === option
                    ? "border-foreground bg-foreground text-background"
                    : "border-border text-foreground/70 hover:border-foreground/50 hover:text-foreground",
                )}
              >
                {option === "oidc" ? "OIDC / OAuth 2.0" : "SAML 2.0"}
              </button>
            ))}
          </div>
        )}

        <Field
          label="Provider ID"
          htmlFor="provider-id"
          hint="Lowercase identifier used in callback URLs, e.g. okta or entra-id."
        >
          <input
            id="provider-id"
            value={providerId}
            onChange={(event) => setProviderId(event.target.value)}
            placeholder="okta"
            disabled={editing || busy}
            autoComplete="off"
            spellCheck={false}
            className={inputClass}
          />
        </Field>

        <Field
          label="Email domain"
          htmlFor="provider-domain"
          hint="Users with this email domain sign in through this provider."
        >
          <input
            id="provider-domain"
            value={domain}
            onChange={(event) => setDomain(event.target.value)}
            placeholder="acme.com"
            disabled={busy}
            autoComplete="off"
            spellCheck={false}
            className={inputClass}
          />
        </Field>

        {type === "oidc" ? (
          <>
            <Field
              label="Issuer URL"
              htmlFor="provider-issuer"
              hint={
                <>
                  Okta: <code className="font-mono">https://acme.okta.com</code>. Entra ID:{" "}
                  <code className="font-mono">
                    https://login.microsoftonline.com/&lt;tenant-id&gt;/v2.0
                  </code>
                  .
                </>
              }
            >
              <input
                id="provider-issuer"
                value={issuer}
                onChange={(event) => setIssuer(event.target.value)}
                placeholder="https://acme.okta.com"
                disabled={busy}
                autoComplete="off"
                spellCheck={false}
                className={inputClass}
              />
            </Field>
            <Field
              label="Client ID"
              htmlFor="provider-client-id"
              hint={
                editing && provider?.oidcConfig
                  ? `Current client ID ends in ${provider.oidcConfig.clientIdLastFour}.`
                  : undefined
              }
            >
              <input
                id="provider-client-id"
                value={clientId}
                onChange={(event) => setClientId(event.target.value)}
                placeholder={editing ? "Leave blank to keep current" : "0oa1b2c3d4e5f6g7h8i9"}
                disabled={busy}
                autoComplete="off"
                spellCheck={false}
                className={inputClass}
              />
            </Field>
            <Field label="Client secret" htmlFor="provider-client-secret">
              <input
                id="provider-client-secret"
                type="password"
                value={clientSecret}
                onChange={(event) => setClientSecret(event.target.value)}
                placeholder={editing ? "Leave blank to keep current" : "Paste the client secret"}
                disabled={busy}
                autoComplete="new-password"
                className={inputClass}
              />
            </Field>
            <Field
              label="Discovery endpoint (optional)"
              htmlFor="provider-discovery"
              hint="Detected from the issuer when left blank."
            >
              <input
                id="provider-discovery"
                value={discoveryEndpoint}
                onChange={(event) => setDiscoveryEndpoint(event.target.value)}
                placeholder="https://acme.okta.com/.well-known/openid-configuration"
                disabled={busy}
                autoComplete="off"
                spellCheck={false}
                className={inputClass}
              />
            </Field>
          </>
        ) : (
          <>
            <CopyField label="SP Entity ID / Audience URI" value={spEntityId} />
            <CopyField label="ACS URL / Single sign-on URL" value={acsUrl} />
            <Field
              label="IdP metadata XML"
              htmlFor="provider-idp-metadata"
              hint="Paste the full metadata XML from Okta or Microsoft Entra ID. When provided, the SSO URL and certificate below are optional."
            >
              <textarea
                id="provider-idp-metadata"
                value={idpMetadata}
                onChange={(event) => setIdpMetadata(event.target.value)}
                rows={4}
                placeholder="<EntityDescriptor ...>"
                disabled={busy}
                spellCheck={false}
                className={cn(inputClass, "font-mono text-xs")}
              />
            </Field>
            <Field
              label="IdP SSO URL"
              htmlFor="provider-entry-point"
              hint="Sign On URL from Okta, or Login URL from Entra ID."
            >
              <input
                id="provider-entry-point"
                value={entryPoint}
                onChange={(event) => setEntryPoint(event.target.value)}
                placeholder="https://acme.okta.com/app/.../sso/saml"
                disabled={busy}
                autoComplete="off"
                spellCheck={false}
                className={inputClass}
              />
            </Field>
            <Field
              label="X.509 signing certificate"
              htmlFor="provider-cert"
              hint={
                editing
                  ? "Leave blank to keep the current certificate."
                  : "Paste the IdP signing certificate, with or without PEM headers."
              }
            >
              <textarea
                id="provider-cert"
                value={cert}
                onChange={(event) => setCert(event.target.value)}
                rows={3}
                placeholder="-----BEGIN CERTIFICATE-----"
                disabled={busy}
                spellCheck={false}
                className={cn(inputClass, "font-mono text-xs")}
              />
            </Field>
          </>
        )}

        {error && (
          <p role="alert" className={`text-sm ${tone.danger}`}>
            {error}
          </p>
        )}

        <div className="flex gap-3 pt-1">
          <button
            type="button"
            onClick={onClose}
            disabled={busy}
            className={`flex-1 p-2.5 text-sm ${secondaryButton}`}
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={busy}
            aria-busy={busy}
            className={`flex-1 p-2.5 text-sm ${primaryButton}`}
          >
            {busy ? "Saving…" : editing ? "Save changes" : "Add provider"}
          </button>
        </div>
      </form>
    </Dialog>
  );
}

function ScimTokenDialog({
  existingProviderIds,
  ssoProviderIds,
  onClose,
  onGenerate,
}: {
  existingProviderIds: string[];
  ssoProviderIds: string[];
  onClose: () => void;
  onGenerate: (providerId: string) => Promise<{ scimToken: string }>;
}) {
  const suggestedProviderId = ssoProviderIds[0] ? `${ssoProviderIds[0]}-scim` : "okta-scim";
  const [providerId, setProviderId] = useState(
    existingProviderIds.includes(suggestedProviderId) ? "entra-id-scim" : suggestedProviderId,
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [token, setToken] = useState<string | null>(null);

  const handleGenerate = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy) return;
    setError("");
    const normalized = providerId.trim().toLowerCase();
    if (!normalized || !/^[a-z0-9][a-z0-9-]*$/.test(normalized)) {
      setError("Provider ID must use lowercase letters, numbers, and dashes.");
      return;
    }
    setBusy(true);
    try {
      const result = await onGenerate(normalized);
      setToken(result.scimToken);
    } catch (err) {
      setError(errorMessage(err, "Could not generate a SCIM token."));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open onClose={busy ? () => {} : onClose} closeOnBackdrop={!busy}>
      <div className="max-h-[85dvh] space-y-4 overflow-y-auto p-5">
        <div className="space-y-1">
          <h2 className="text-base font-semibold text-foreground">Generate SCIM token</h2>
          <p className="text-xs text-muted-foreground text-pretty">
            Create a token for this organization. Relic stores only a hash of the token and shows it
            once.
          </p>
        </div>

        {token ? (
          <>
            <div className="space-y-2 border border-yellow-500/40 bg-yellow-500/5 p-3">
              <p className="text-xs font-medium text-foreground">
                Copy this token now. It won&apos;t be shown again.
              </p>
              <CopyField label="SCIM bearer token" value={token} />
            </div>
            <button
              type="button"
              onClick={onClose}
              className={`w-full p-2.5 text-sm ${primaryButton}`}
            >
              Done
            </button>
          </>
        ) : (
          <form onSubmit={handleGenerate} className="space-y-4">
            <Field
              label="Provider ID"
              htmlFor="scim-provider-id"
              hint="A name for this SCIM connection, such as okta-scim. It must differ from your SSO provider ID."
            >
              <input
                id="scim-provider-id"
                value={providerId}
                onChange={(event) => setProviderId(event.target.value)}
                placeholder="okta"
                disabled={busy}
                autoComplete="off"
                spellCheck={false}
                className={inputClass}
              />
            </Field>
            {error && (
              <p role="alert" className={`text-sm ${tone.danger}`}>
                {error}
              </p>
            )}
            <div className="flex gap-3 pt-1">
              <button
                type="button"
                onClick={onClose}
                disabled={busy}
                className={`flex-1 p-2.5 text-sm ${secondaryButton}`}
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={busy}
                aria-busy={busy}
                className={`flex-1 p-2.5 text-sm ${primaryButton}`}
              >
                {busy ? "Generating…" : "Generate token"}
              </button>
            </div>
          </form>
        )}
      </div>
    </Dialog>
  );
}

function CreateOrganizationDialog({
  onClose,
  onCreate,
}: {
  onClose: () => void;
  onCreate: (input: { name: string; slug: string }) => Promise<void>;
}) {
  const [name, setName] = useState("");
  const [slug, setSlug] = useState("");
  const [slugTouched, setSlugTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy) return;
    setError("");
    const trimmedName = name.trim();
    const finalSlug = (slugTouched ? slug : slugify(trimmedName)).trim();
    if (!trimmedName || !finalSlug) {
      setError("Enter an organization name.");
      return;
    }
    setBusy(true);
    try {
      await onCreate({ name: trimmedName, slug: finalSlug });
      onClose();
    } catch (err) {
      setError(errorMessage(err, "Could not create the organization."));
      setBusy(false);
    }
  };

  return (
    <Dialog open onClose={busy ? () => {} : onClose} closeOnBackdrop={!busy}>
      <form onSubmit={handleSubmit} className="max-h-[85dvh] space-y-4 overflow-y-auto p-5">
        <div className="space-y-1">
          <h2 className="text-base font-semibold text-foreground">Create organization</h2>
          <p className="text-xs text-muted-foreground text-pretty">
            Organizations group your team&apos;s SSO and SCIM configuration.
          </p>
        </div>
        <Field label="Organization name" htmlFor="org-name">
          <input
            id="org-name"
            value={name}
            onChange={(event) => {
              setName(event.target.value);
              if (!slugTouched) setSlug(slugify(event.target.value));
            }}
            placeholder="Acme"
            disabled={busy}
            autoFocus
            className={inputClass}
          />
        </Field>
        <Field label="Slug" htmlFor="org-slug" hint="Used in sign-in URLs and API calls.">
          <input
            id="org-slug"
            value={slug}
            onChange={(event) => {
              setSlugTouched(true);
              setSlug(slugify(event.target.value));
            }}
            placeholder="acme"
            disabled={busy}
            autoComplete="off"
            spellCheck={false}
            className={inputClass}
          />
        </Field>
        {error && (
          <p role="alert" className={`text-sm ${tone.danger}`}>
            {error}
          </p>
        )}
        <div className="flex gap-3 pt-1">
          <button
            type="button"
            onClick={onClose}
            disabled={busy}
            className={`flex-1 p-2.5 text-sm ${secondaryButton}`}
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={busy}
            aria-busy={busy}
            className={`flex-1 p-2.5 text-sm ${primaryButton}`}
          >
            {busy ? "Creating…" : "Create organization"}
          </button>
        </div>
      </form>
    </Dialog>
  );
}

function RemoveMemberDialog({
  member,
  onClose,
  onRemove,
}: {
  member: OrganizationMember;
  onClose: () => void;
  onRemove: () => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const handleRemove = async () => {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await onRemove();
      onClose();
    } catch (err) {
      setError(errorMessage(err, "Could not remove the member."));
      setBusy(false);
    }
  };

  return (
    <Dialog open onClose={busy ? () => {} : onClose} closeOnBackdrop={!busy}>
      <div className="max-h-[85dvh] space-y-4 overflow-y-auto p-5">
        <div className="space-y-2">
          <h2 className="text-base font-semibold text-foreground">Remove {member.email}?</h2>
          <p className="text-sm leading-relaxed text-foreground/70 text-pretty">
            Their project shares will be revoked immediately, and the owner of each affected project
            will need to rotate the project key on their device.
          </p>
        </div>
        {error && (
          <p role="alert" className={`text-sm ${tone.danger}`}>
            {error}
          </p>
        )}
        <div className="flex gap-3 pt-1">
          <button
            type="button"
            onClick={onClose}
            disabled={busy}
            className={`flex-1 p-2.5 text-sm ${secondaryButton}`}
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={() => void handleRemove()}
            disabled={busy}
            aria-busy={busy}
            className={`flex-1 p-2.5 text-sm ${dangerButton}`}
          >
            {busy ? "Removing…" : "Remove member"}
          </button>
        </div>
      </div>
    </Dialog>
  );
}

export function OrganizationSettings({
  data,
  pendingRotations,
  isLoading,
  selectedOrganizationId,
  onSelectOrganization,
  actions,
}: OrganizationSettingsProps) {
  const [createOrgOpen, setCreateOrgOpen] = useState(false);
  const [providerDialog, setProviderDialog] = useState<
    { mode: "create" } | { mode: "edit"; provider: SsoProviderSettings } | null
  >(null);
  const [scimDialogOpen, setScimDialogOpen] = useState(false);
  const [removeMemberTarget, setRemoveMemberTarget] = useState<OrganizationMember | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [actionError, setActionError] = useState("");
  const [actionNotice, setActionNotice] = useState("");

  const selected = data?.selected ?? null;
  const isAdmin = selected?.isAdmin ?? false;
  const organizationId = selected?.organization.id;
  const baseUrl = data?.baseUrl ?? "";

  const runAction = useCallback(
    async (key: string, action: () => Promise<void>, notice: string, fallback: string) => {
      if (busyKey) return;
      setBusyKey(key);
      setActionError("");
      setActionNotice("");
      try {
        await action();
        setActionNotice(notice);
      } catch (err) {
        setActionError(errorMessage(err, fallback));
      } finally {
        setBusyKey(null);
      }
    },
    [busyKey],
  );

  return (
    <div className="mx-auto w-full max-w-5xl space-y-6 px-4 py-8 sm:space-y-8 sm:px-6 sm:py-10 lg:px-12">
      <PageHeader
        title="Organization"
        description="Single sign-on and SCIM provisioning for your team."
        actions={
          data && (
            <button
              type="button"
              onClick={() => setCreateOrgOpen(true)}
              className={`flex items-center gap-2 px-3.5 py-2 text-sm ${secondaryButton}`}
            >
              <Plus className="size-4" aria-hidden="true" />
              New organization
            </button>
          )
        }
      />

      {isLoading ? (
        <div className="space-y-5">
          <CardSkeleton label="organization" rows={2} />
          <CardSkeleton label="identity providers" rows={3} />
        </div>
      ) : !data || data.organizations.length === 0 || !selected ? (
        <DashboardCard
          title="Set up an organization"
          description="Create an organization to configure SAML/OIDC single sign-on and SCIM provisioning."
        >
          <EmptyState
            icon={Building2}
            title="No organization yet"
            action={
              <button
                type="button"
                onClick={() => setCreateOrgOpen(true)}
                className={`flex items-center gap-2 px-4 py-2 text-sm ${primaryButton}`}
              >
                <Plus className="size-4" aria-hidden="true" />
                Create organization
              </button>
            }
          >
            You&apos;ll become the owner and can add identity providers right after.
          </EmptyState>
        </DashboardCard>
      ) : (
        <div className="space-y-4 sm:space-y-5">
          {actionError && (
            <p
              role="alert"
              className={`border border-red-500/30 bg-red-500/5 p-3 text-sm ${tone.danger}`}
            >
              {actionError}
            </p>
          )}
          {actionNotice && (
            <p
              role="status"
              className={`flex items-center gap-2 border border-border bg-muted/20 p-3 text-sm ${tone.success}`}
            >
              <CheckCircle2 className="size-4 shrink-0" aria-hidden="true" />
              {actionNotice}
            </p>
          )}

          <DashboardCard
            title={
              <span className="flex items-center gap-2">
                {selected.organization.name}
                <RoleBadge role={selected.role} />
              </span>
            }
            description={`Organization slug: ${selected.organization.slug}`}
            action={
              data.organizations.length > 1 ? (
                <label className="flex items-center gap-2 text-xs text-muted-foreground">
                  <span className="sr-only">Switch organization</span>
                  <select
                    value={selectedOrganizationId ?? selected.organization.id}
                    onChange={(event) => onSelectOrganization(event.target.value)}
                    className="border border-border bg-background px-2 py-1.5 text-xs text-foreground focus-visible:border-foreground focus-visible:outline-none"
                  >
                    {data.organizations.map((organization) => (
                      <option key={organization.id} value={organization.id}>
                        {organization.name}
                      </option>
                    ))}
                  </select>
                </label>
              ) : undefined
            }
          >
            <div className="flex items-start gap-3 border border-border bg-muted/20 p-3">
              <ShieldCheck className={`mt-0.5 size-4 shrink-0 ${tone.info}`} aria-hidden="true" />
              <div className="space-y-0.5 text-sm">
                <p className="font-medium text-foreground">SSO replaces sign-in only</p>
                <p className="text-xs text-muted-foreground text-pretty">
                  Members still set a master password in the Relic CLI. It encrypts their private
                  key on their device, and Relic never sees it. SCIM deprovisioning revokes project
                  access and queues the same project key rotation as removing a collaborator.
                </p>
              </div>
            </div>
          </DashboardCard>

          {ssoEnabled && (
            <DashboardCard
              title="Single sign-on"
              description="Let members sign in with SAML 2.0 or OIDC through your identity provider."
              action={
                isAdmin ? (
                  <button
                    type="button"
                    onClick={() => setProviderDialog({ mode: "create" })}
                    className={`flex items-center gap-1.5 px-3 py-1.5 text-xs ${primaryButton}`}
                  >
                    <Plus className="size-3.5" aria-hidden="true" />
                    Add provider
                  </button>
                ) : undefined
              }
            >
              {!isAdmin ? (
                <p className="text-sm text-muted-foreground">
                  Only organization owners and admins can configure single sign-on.
                </p>
              ) : selected.ssoProviders.length === 0 ? (
                <EmptyState
                  icon={KeyRound}
                  title="No identity provider configured"
                  action={
                    <button
                      type="button"
                      onClick={() => setProviderDialog({ mode: "create" })}
                      className={`flex items-center gap-2 px-4 py-2 text-sm ${primaryButton}`}
                    >
                      <Plus className="size-4" aria-hidden="true" />
                      Add provider
                    </button>
                  }
                >
                  Add Okta, Microsoft Entra ID, or any SAML/OIDC provider, then verify the email
                  domain with a DNS TXT record.
                </EmptyState>
              ) : (
                <div className="space-y-3">
                  {selected.ssoProviders.map((provider) => {
                    const domains = provider.domain
                      .split(",")
                      .map((entry) => entry.trim())
                      .filter(Boolean);
                    const verifyBusy = busyKey === `verify:${provider.providerId}`;
                    const deleteBusy = busyKey === `delete:${provider.providerId}`;
                    const tokenBusy = busyKey === `token:${provider.providerId}`;
                    const verification = provider.domainVerification;
                    const identifier =
                      verification?.identifier ?? `_better-auth-token-${provider.providerId}`;
                    return (
                      <div
                        key={provider.providerId}
                        className="space-y-3 border border-border p-3 sm:p-4"
                      >
                        <div className="flex flex-wrap items-start justify-between gap-3">
                          <div className="min-w-0 space-y-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <h3 className="font-mono text-sm font-medium text-foreground">
                                {provider.providerId}
                              </h3>
                              <span className="border border-border px-1.5 py-0.5 font-mono text-[10px] uppercase tracking-wide text-muted-foreground">
                                {provider.type}
                              </span>
                              <StatusLabel
                                status={provider.domainVerified ? "verified" : "pending DNS"}
                                toneName={provider.domainVerified ? "success" : "warning"}
                              />
                            </div>
                            <p className="break-all text-xs text-muted-foreground">
                              {provider.domain} · {provider.issuer}
                            </p>
                          </div>
                          <div className="flex shrink-0 items-center gap-2">
                            <button
                              type="button"
                              onClick={() => setProviderDialog({ mode: "edit", provider })}
                              className={rowActionButton}
                            >
                              Edit
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                void runAction(
                                  `delete:${provider.providerId}`,
                                  () => actions.deleteProvider(provider.providerId),
                                  `Removed ${provider.providerId}.`,
                                  "Could not remove the identity provider.",
                                )
                              }
                              disabled={busyKey !== null}
                              aria-busy={deleteBusy}
                              className={rowDangerButton}
                            >
                              <Trash2 className="size-3.5" aria-hidden="true" />
                              {deleteBusy ? "Removing…" : "Remove"}
                            </button>
                          </div>
                        </div>

                        {provider.type === "oidc" ? (
                          <div className="grid gap-2 sm:grid-cols-2">
                            <CopyField label="Redirect URI" value={provider.redirectUri} />
                            <div className="space-y-1">
                              <p className="text-xs text-muted-foreground">Client ID</p>
                              <p className="border border-border bg-muted/20 px-2.5 py-2 font-mono text-xs text-foreground">
                                {provider.oidcConfig?.clientIdLastFour ?? "****"}
                              </p>
                            </div>
                          </div>
                        ) : (
                          <div className="grid gap-2 sm:grid-cols-2">
                            <CopyField label="ACS URL" value={provider.samlAcsUrl} />
                            <CopyField label="SP metadata URL" value={provider.spMetadataUrl} />
                          </div>
                        )}

                        {!provider.domainVerified && (
                          <div className="space-y-3 border border-yellow-500/30 bg-yellow-500/5 p-3">
                            <div className="space-y-0.5">
                              <p className="text-xs font-medium text-foreground">
                                Verify domain ownership
                              </p>
                              <p className="text-xs text-muted-foreground text-pretty">
                                Add a DNS TXT record for{" "}
                                <span className="font-mono text-foreground">
                                  {domains.join(", ") || provider.domain}
                                </span>
                                , then verify. Sign-in stays blocked until the domain is verified.
                              </p>
                            </div>
                            {domains.map((domain) => (
                              <CopyField
                                key={domain}
                                label={
                                  domains.length > 1
                                    ? `TXT record name (${domain})`
                                    : "TXT record name"
                                }
                                value={`${identifier}.${domain}`}
                              />
                            ))}
                            {verification?.token ? (
                              <CopyField
                                label="TXT record value"
                                value={`${identifier}=${verification.token}`}
                              />
                            ) : (
                              <p className="text-xs text-muted-foreground">
                                No active verification token. Request a new one to continue.
                              </p>
                            )}
                            <div className="flex flex-wrap gap-2">
                              <button
                                type="button"
                                onClick={() =>
                                  void runAction(
                                    `verify:${provider.providerId}`,
                                    () => actions.verifyDomain(provider.providerId),
                                    `Verified ${provider.domain}.`,
                                    "Could not verify the domain. Check the TXT record and try again.",
                                  )
                                }
                                disabled={busyKey !== null || !verification?.token}
                                aria-busy={verifyBusy}
                                className={rowActionButton}
                              >
                                {verifyBusy ? (
                                  <LoaderCircle
                                    className="size-3.5 motion-safe:animate-spin"
                                    aria-hidden="true"
                                  />
                                ) : (
                                  <RefreshCw className="size-3.5" aria-hidden="true" />
                                )}
                                {verifyBusy ? "Verifying…" : "Verify domain"}
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  void runAction(
                                    `token:${provider.providerId}`,
                                    () => actions.requestDomainVerification(provider.providerId),
                                    "Created a new verification token.",
                                    "Could not create a verification token.",
                                  )
                                }
                                disabled={busyKey !== null}
                                aria-busy={tokenBusy}
                                className={rowActionButton}
                              >
                                {tokenBusy ? "Requesting…" : "New token"}
                              </button>
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </DashboardCard>
          )}

          <DashboardCard
            title="SCIM provisioning"
            description="Provision members from your identity provider and remove their access automatically when they leave."
            action={
              isAdmin ? (
                <button
                  type="button"
                  onClick={() => setScimDialogOpen(true)}
                  className={`flex items-center gap-1.5 px-3 py-1.5 text-xs ${primaryButton}`}
                >
                  <Plus className="size-3.5" aria-hidden="true" />
                  Generate token
                </button>
              ) : undefined
            }
          >
            {!isAdmin ? (
              <p className="text-sm text-muted-foreground">
                Only organization owners and admins can configure SCIM provisioning.
              </p>
            ) : (
              <div className="space-y-4">
                <CopyField label="SCIM base URL" value={data.scimBaseUrl} />
                {selected.scimConnections.length === 0 ? (
                  <p className="text-xs text-muted-foreground text-pretty">
                    No SCIM tokens yet. Generate a token and paste it into your identity
                    provider&apos;s SCIM connection settings.
                  </p>
                ) : (
                  <div className="space-y-2">
                    {selected.scimConnections.map((connection) => {
                      const revokeBusy = busyKey === `scim:${connection.providerId}`;
                      return (
                        <div
                          key={connection.id}
                          className="flex flex-wrap items-center justify-between gap-3 border border-border p-3"
                        >
                          <div className="min-w-0">
                            <p className="font-mono text-sm text-foreground">
                              {connection.providerId}
                            </p>
                            <p className="text-xs text-muted-foreground">
                              Token stored hashed. Revoking it stops provisioning immediately.
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={() =>
                              void runAction(
                                `scim:${connection.providerId}`,
                                () => actions.deleteScimConnection(connection.providerId),
                                `Revoked the SCIM token for ${connection.providerId}.`,
                                "Could not revoke the SCIM token.",
                              )
                            }
                            disabled={busyKey !== null}
                            aria-busy={revokeBusy}
                            className={rowDangerButton}
                          >
                            <Trash2 className="size-3.5" aria-hidden="true" />
                            {revokeBusy ? "Revoking…" : "Revoke token"}
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}
                <p className="text-xs leading-relaxed text-foreground/70 text-pretty">
                  When SCIM deactivates or deletes a user, Relic removes their organization
                  membership, revokes their project shares and API keys, signs them out, and queues
                  a project key rotation for each affected project owner. The rotation completes on
                  the owner&apos;s device, so secret values never leave it unencrypted.
                </p>
              </div>
            )}
          </DashboardCard>

          {pendingRotations.length > 0 && (
            <DashboardCard
              title="Pending key rotations"
              description="These projects had a collaborator removed by SCIM. Rotate the project key from your device to finish revoking access."
            >
              <div className="space-y-2">
                {pendingRotations.map((rotation) => (
                  <div
                    key={rotation.id}
                    className="flex flex-wrap items-center justify-between gap-2 border border-border p-3"
                  >
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-foreground">{rotation.projectName}</p>
                      <p className="text-xs text-muted-foreground">
                        {rotation.revokedUserEmail ?? rotation.revokedUserId} ·{" "}
                        {rotation.reason === "deactivated" ? "deactivated" : "deprovisioned"} ·{" "}
                        {formatDate(rotation.requestedAt)}
                      </p>
                    </div>
                    <StatusLabel status="rotation queued" toneName="warning" />
                  </div>
                ))}
              </div>
            </DashboardCard>
          )}

          <DashboardCard
            title="Members"
            description="People in this organization. Removing someone revokes their project access and queues key rotation."
          >
            <div className="divide-y divide-border">
              {selected.members.map((member) => {
                const removeBusy = busyKey === `member:${member.id}`;
                return (
                  <div
                    key={member.id}
                    className="flex flex-wrap items-center justify-between gap-3 py-2.5 first:pt-0 last:pb-0"
                  >
                    <div className="min-w-0">
                      <p className="truncate text-sm text-foreground">{member.name}</p>
                      <p className="truncate font-mono text-xs text-muted-foreground">
                        {member.email}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      {member.banned && <StatusLabel status="deactivated" toneName="danger" />}
                      <RoleBadge role={member.role} />
                      {isAdmin && (
                        <button
                          type="button"
                          onClick={() => setRemoveMemberTarget(member)}
                          disabled={busyKey !== null}
                          aria-busy={removeBusy}
                          className={rowDangerButton}
                        >
                          <UserMinus className="size-3.5" aria-hidden="true" />
                          Remove
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </DashboardCard>
        </div>
      )}

      {createOrgOpen && (
        <CreateOrganizationDialog
          onClose={() => setCreateOrgOpen(false)}
          onCreate={actions.createOrganization}
        />
      )}

      {providerDialog && organizationId && (
        <ProviderFormDialog
          mode={providerDialog.mode}
          provider={providerDialog.mode === "edit" ? providerDialog.provider : undefined}
          baseUrl={baseUrl}
          onClose={() => setProviderDialog(null)}
          onCreate={actions.registerProvider}
          onUpdate={actions.updateProvider}
        />
      )}

      {scimDialogOpen && organizationId && (
        <ScimTokenDialog
          existingProviderIds={selected?.scimConnections.map((c) => c.providerId) ?? []}
          ssoProviderIds={selected?.ssoProviders.map((provider) => provider.providerId) ?? []}
          onClose={() => setScimDialogOpen(false)}
          onGenerate={actions.generateScimToken}
        />
      )}

      {removeMemberTarget && (
        <RemoveMemberDialog
          member={removeMemberTarget}
          onClose={() => setRemoveMemberTarget(null)}
          onRemove={() => actions.removeMember(removeMemberTarget)}
        />
      )}
    </div>
  );
}
