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
  dashboardInput,
  EmptyState,
  StatusLabel,
  tone,
} from "@/components/dashboard/primitives";
import { useFormat } from "@/lib/format";
import { type MessageKey, Trans, useI18n } from "@/lib/i18n";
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
    idpEntityId?: string;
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
      idpEntityId?: string;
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
  idpEntityId?: string;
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

const inputClass = cn(dashboardInput, "min-h-11");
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
  const { t } = useI18n();

  return (
    <div className="min-w-0 space-y-1.5">
      <p className="text-[13px] leading-5 text-muted-foreground">{label}</p>
      <div className="flex items-center gap-2 border border-border bg-muted/20 ps-3">
        <code className="min-w-0 flex-1 overflow-x-auto whitespace-nowrap font-mono text-xs text-foreground scrollbar-none">
          {value}
        </code>
        <CopyButton value={value} label={t("org.copyField", { label })} />
      </div>
    </div>
  );
}

const ROLES: Record<string, MessageKey> = {
  owner: "team.owner",
  admin: "org.roleAdmin",
  member: "org.roleMember",
};

function RoleBadge({ role }: { role: string }) {
  const { t } = useI18n();
  const label = ROLES[role];

  return (
    <span className="inline-flex shrink-0 items-center bg-muted px-1.5 py-0.5 font-mono text-xs text-foreground/70">
      {label ? t(label) : role}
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
      {hint && <p className="text-[13px] leading-5 text-muted-foreground text-pretty">{hint}</p>}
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
  const { t } = useI18n();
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
  const [idpEntityId, setIdpEntityId] = useState(provider?.samlConfig?.idpEntityId ?? "");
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
      setError(t("org.providerIdError"));
      return;
    }
    if (!domain.trim()) {
      setError(t("org.domainError"));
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
        setError(t("org.changeOne"));
        return;
      }
      if (
        type === "saml" &&
        !entryPoint.trim() &&
        !cert.trim() &&
        !idpMetadata.trim() &&
        !domain.trim()
      ) {
        setError(t("org.changeOne"));
        return;
      }
    }

    if (
      !editing &&
      type === "oidc" &&
      (!issuer.trim() || !clientId.trim() || !clientSecret.trim())
    ) {
      setError(t("org.oidcRequired"));
      return;
    }
    // Sign-in needs the IdP's entity ID, which providers saved before Better Auth 1.7 may lack.
    const hasIdpMetadata =
      idpMetadata.trim() !== "" || (editing && provider?.samlConfig?.hasIdpMetadata === true);
    if (
      type === "saml" &&
      !hasIdpMetadata &&
      (!idpEntityId.trim() || (!editing && (!entryPoint.trim() || !cert.trim())))
    ) {
      setError(t("org.samlRequired"));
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
          idpEntityId: idpEntityId.trim() || undefined,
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
          idpEntityId: idpEntityId.trim() || undefined,
          entryPoint: entryPoint.trim() || undefined,
          cert: cert.trim() || undefined,
          idpMetadata: idpMetadata.trim() || undefined,
        });
      }
      onClose();
    } catch (err) {
      setError(errorMessage(err, t("org.actionError")));
      setBusy(false);
    }
  };

  return (
    <Dialog open onClose={busy ? () => {} : onClose} closeOnBackdrop={!busy}>
      <form onSubmit={handleSubmit} className="max-h-[85dvh] space-y-4 overflow-y-auto p-5">
        <div className="space-y-1">
          <h2 className="text-lg font-medium tracking-tight">
            {t(editing ? "org.editProvider" : "org.addProviderTitle")}
          </h2>
          <p className="text-[13px] leading-5 text-muted-foreground text-pretty">
            {t("org.providerText")}
          </p>
        </div>

        {!editing && (
          <div
            className="grid grid-cols-2 gap-2"
            role="radiogroup"
            aria-label={t("org.providerType")}
          >
            {(["oidc", "saml"] as const).map((option) => (
              <button
                key={option}
                type="button"
                role="radio"
                aria-checked={type === option}
                onClick={() => setType(option)}
                className={cn(
                  " border px-3 py-2 text-sm transition-colors",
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

        <Field label={t("org.providerId")} htmlFor="provider-id" hint={t("org.providerIdHint")}>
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

        <Field label={t("org.domain")} htmlFor="provider-domain" hint={t("org.domainHint")}>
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
              label={t("org.issuer")}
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
              label={t("org.clientId")}
              htmlFor="provider-client-id"
              hint={
                editing && provider?.oidcConfig
                  ? t("org.clientIdHint", { digits: provider.oidcConfig.clientIdLastFour })
                  : undefined
              }
            >
              <input
                id="provider-client-id"
                value={clientId}
                onChange={(event) => setClientId(event.target.value)}
                placeholder={editing ? t("org.keepCurrent") : "0oa1b2c3d4e5f6g7h8i9"}
                disabled={busy}
                autoComplete="off"
                spellCheck={false}
                className={inputClass}
              />
            </Field>
            <Field label={t("org.clientSecret")} htmlFor="provider-client-secret">
              <input
                id="provider-client-secret"
                type="password"
                value={clientSecret}
                onChange={(event) => setClientSecret(event.target.value)}
                placeholder={t(editing ? "org.keepCurrent" : "org.clientSecretPaste")}
                disabled={busy}
                autoComplete="new-password"
                className={inputClass}
              />
            </Field>
            <Field
              label={t("org.discovery")}
              htmlFor="provider-discovery"
              hint={t("org.discoveryHint")}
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
            <CopyField label={t("org.entityId")} value={spEntityId} />
            <CopyField label={t("org.acsSso")} value={acsUrl} />
            <Field
              label={t("org.idpMetadata")}
              htmlFor="provider-idp-metadata"
              hint={t("org.idpMetadataHint")}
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
              label={t("org.idpEntityId")}
              htmlFor="provider-idp-entity-id"
              hint={t("org.idpEntityIdHint")}
            >
              <input
                id="provider-idp-entity-id"
                value={idpEntityId}
                onChange={(event) => setIdpEntityId(event.target.value)}
                placeholder="http://www.okta.com/exk1b2c3d4e5f6g7h8i9"
                disabled={busy}
                autoComplete="off"
                spellCheck={false}
                className={inputClass}
              />
            </Field>
            <Field
              label={t("org.idpUrl")}
              htmlFor="provider-entry-point"
              hint={t("org.idpUrlHint")}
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
              label={t("org.certificate")}
              htmlFor="provider-cert"
              hint={t(editing ? "org.keepCurrent" : "org.certificateHint")}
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
            className={`flex-1 min-h-11 px-5 text-sm ${secondaryButton}`}
          >
            {t("common.cancel")}
          </button>
          <button
            type="submit"
            disabled={busy}
            aria-busy={busy}
            className={`flex-1 min-h-11 px-5 text-sm ${primaryButton}`}
          >
            {t(busy ? "settings.saving" : editing ? "vault.saveChanges" : "org.addProvider")}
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
  const { t } = useI18n();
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
      setError(t("org.providerIdError"));
      return;
    }
    setBusy(true);
    try {
      const result = await onGenerate(normalized);
      setToken(result.scimToken);
    } catch (err) {
      setError(errorMessage(err, t("org.actionError")));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open onClose={busy ? () => {} : onClose} closeOnBackdrop={!busy}>
      <div className="max-h-[85dvh] space-y-4 overflow-y-auto p-5">
        <div className="space-y-1">
          <h2 className="text-lg font-medium tracking-tight">{t("org.scimTitle")}</h2>
          <p className="text-[13px] leading-5 text-muted-foreground text-pretty">
            {t("org.scimDialogText")}
          </p>
        </div>

        {token ? (
          <>
            <div className="space-y-2 border border-yellow-500/40 bg-yellow-500/5 p-3">
              <p className="text-sm font-medium text-foreground">{t("org.scimCopy")}</p>
              <CopyField label={t("org.scimToken")} value={token} />
            </div>
            <button
              type="button"
              onClick={onClose}
              className={`w-full min-h-11 px-5 text-sm ${primaryButton}`}
            >
              {t("settings.apiKeys.done")}
            </button>
          </>
        ) : (
          <form onSubmit={handleGenerate} className="space-y-4">
            <Field
              label={t("org.providerId")}
              htmlFor="scim-provider-id"
              hint={t("org.scimIdHint")}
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
                className={`flex-1 min-h-11 px-5 text-sm ${secondaryButton}`}
              >
                {t("common.cancel")}
              </button>
              <button
                type="submit"
                disabled={busy}
                aria-busy={busy}
                className={`flex-1 min-h-11 px-5 text-sm ${primaryButton}`}
              >
                {t(busy ? "org.generating" : "org.generateToken")}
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
  const { t } = useI18n();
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
      setError(t("org.nameRequired"));
      return;
    }
    setBusy(true);
    try {
      await onCreate({ name: trimmedName, slug: finalSlug });
      onClose();
    } catch (err) {
      setError(errorMessage(err, t("org.actionError")));
      setBusy(false);
    }
  };

  return (
    <Dialog open onClose={busy ? () => {} : onClose} closeOnBackdrop={!busy}>
      <form onSubmit={handleSubmit} className="max-h-[85dvh] space-y-4 overflow-y-auto p-5">
        <div className="space-y-1">
          <h2 className="text-lg font-medium tracking-tight">{t("org.create")}</h2>
          <p className="text-[13px] leading-5 text-muted-foreground text-pretty">
            {t("org.createText")}
          </p>
        </div>
        <Field label={t("org.name")} htmlFor="org-name">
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
        <Field label={t("org.slug")} htmlFor="org-slug" hint={t("org.slugHint")}>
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
            className={`flex-1 min-h-11 px-5 text-sm ${secondaryButton}`}
          >
            {t("common.cancel")}
          </button>
          <button
            type="submit"
            disabled={busy}
            aria-busy={busy}
            className={`flex-1 min-h-11 px-5 text-sm ${primaryButton}`}
          >
            {t(busy ? "settings.apiKeys.creating" : "org.create")}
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
  const { t } = useI18n();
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
      setError(errorMessage(err, t("org.actionError")));
      setBusy(false);
    }
  };

  return (
    <Dialog open onClose={busy ? () => {} : onClose} closeOnBackdrop={!busy}>
      <div className="max-h-[85dvh] space-y-4 overflow-y-auto p-5">
        <div className="space-y-2">
          <h2 className="text-lg font-medium tracking-tight wrap-anywhere">
            {t("org.removeTitle", { email: member.email })}
          </h2>
          <p className="text-sm leading-relaxed text-foreground/70 text-pretty">
            {t("org.removeText")}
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
            className={`flex-1 min-h-11 px-5 text-sm ${secondaryButton}`}
          >
            {t("common.cancel")}
          </button>
          <button
            type="button"
            onClick={() => void handleRemove()}
            disabled={busy}
            aria-busy={busy}
            className={`flex-1 min-h-11 px-5 text-sm ${dangerButton}`}
          >
            {t(busy ? "settings.passkeys.removing" : "org.removeMember")}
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
  const { t } = useI18n();
  const { formatDate } = useFormat();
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
    async (
      key: string,
      action: () => Promise<void>,
      notice: string,
      fallback: MessageKey = "org.actionError",
    ) => {
      if (busyKey) return;
      setBusyKey(key);
      setActionError("");
      setActionNotice("");
      try {
        await action();
        setActionNotice(notice);
      } catch (err) {
        setActionError(errorMessage(err, t(fallback)));
      } finally {
        setBusyKey(null);
      }
    },
    [busyKey, t],
  );

  return (
    <div className="site-enter site-sheet">
      <PageHeader
        title={t("dashboard.nav.organization")}
        description={t("org.description")}
        actions={
          data && (
            <button
              type="button"
              onClick={() => setCreateOrgOpen(true)}
              className={`flex items-center gap-2 min-h-11 px-3.5 text-sm ${secondaryButton}`}
            >
              <Plus className="size-4" aria-hidden="true" />
              {t("org.new")}
            </button>
          )
        }
      />

      {isLoading ? (
        <div className="flex flex-col gap-px">
          <CardSkeleton label={t("dashboard.nav.organization")} rows={2} />
          <CardSkeleton label={t("org.sso")} rows={3} />
        </div>
      ) : !data || data.organizations.length === 0 || !selected ? (
        <DashboardCard title={t("org.setUp")} description={t("org.setUpText")}>
          <EmptyState
            icon={Building2}
            title={t("org.none")}
            action={
              <button
                type="button"
                onClick={() => setCreateOrgOpen(true)}
                className={`flex items-center gap-2 min-h-11 px-4 text-sm ${primaryButton}`}
              >
                <Plus className="size-4" aria-hidden="true" />
                {t("org.create")}
              </button>
            }
          >
            {t("org.noneText")}
          </EmptyState>
        </DashboardCard>
      ) : (
        <div className="flex flex-col gap-px">
          {actionError && (
            <p role="alert" className={`bg-background px-5 py-4 text-sm sm:px-6 ${tone.danger}`}>
              {actionError}
            </p>
          )}
          {actionNotice && (
            <p
              role="status"
              className={`flex items-center gap-2 bg-background px-5 py-4 text-sm sm:px-6 ${tone.success}`}
            >
              <CheckCircle2 className="size-4 shrink-0" aria-hidden="true" />
              {actionNotice}
            </p>
          )}

          <DashboardCard
            title={
              <span className="flex flex-wrap items-center gap-2 wrap-anywhere">
                {selected.organization.name}
                <RoleBadge role={selected.role} />
              </span>
            }
            description={t("org.slugLabel", { slug: selected.organization.slug })}
            action={
              data.organizations.length > 1 ? (
                <label className="flex items-center gap-2 text-xs text-muted-foreground">
                  <span className="sr-only">{t("org.switch")}</span>
                  <select
                    value={selectedOrganizationId ?? selected.organization.id}
                    onChange={(event) => onSelectOrganization(event.target.value)}
                    className="min-h-11 max-w-60 border border-foreground/20 bg-card px-3 text-sm text-foreground focus-visible:border-foreground focus-visible:outline-none"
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
            <div className="flex max-w-2xl items-start gap-3">
              <ShieldCheck className={`mt-0.5 size-4 shrink-0 ${tone.info}`} aria-hidden="true" />
              <div className="space-y-1 text-sm">
                <p className="font-medium text-foreground">{t("org.ssoOnly")}</p>
                <p className="text-[13px] leading-5 text-muted-foreground text-pretty">
                  {t("org.ssoOnlyText")}
                </p>
              </div>
            </div>
          </DashboardCard>

          <DashboardCard
            title={t("org.sso")}
            description={t("org.ssoText")}
            action={
              isAdmin && selected.ssoProviders.length > 0 ? (
                <button
                  type="button"
                  onClick={() => setProviderDialog({ mode: "create" })}
                  className={`flex items-center gap-1.5 min-h-11 px-3.5 text-sm ${primaryButton}`}
                >
                  <Plus className="size-3.5" aria-hidden="true" />
                  {t("org.addProvider")}
                </button>
              ) : undefined
            }
            bodyClassName={isAdmin && selected.ssoProviders.length > 0 ? "p-0 sm:p-0" : undefined}
          >
            {!isAdmin ? (
              <p className="text-sm text-muted-foreground">{t("org.adminOnly")}</p>
            ) : selected.ssoProviders.length === 0 ? (
              <EmptyState
                icon={KeyRound}
                title={t("org.noProvider")}
                action={
                  <button
                    type="button"
                    onClick={() => setProviderDialog({ mode: "create" })}
                    className={`flex items-center gap-2 min-h-11 px-4 text-sm ${primaryButton}`}
                  >
                    <Plus className="size-4" aria-hidden="true" />
                    {t("org.addProvider")}
                  </button>
                }
              >
                {t("org.noProviderText")}
              </EmptyState>
            ) : (
              <div className="divide-y divide-border">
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
                    <div key={provider.providerId} className="space-y-4 px-5 py-5 sm:px-6">
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div className="min-w-0 space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <h3 className="font-mono text-sm font-medium text-foreground">
                              {provider.providerId}
                            </h3>
                            <span className="bg-muted px-1.5 py-0.5 font-mono text-xs text-foreground/70">
                              {provider.type}
                            </span>
                            <StatusLabel
                              status={t(
                                provider.domainVerified
                                  ? "settings.account.verified"
                                  : "org.pendingDns",
                              )}
                              toneName={provider.domainVerified ? "success" : "warning"}
                            />
                          </div>
                          <p className="wrap-anywhere text-[13px] leading-5 text-muted-foreground">
                            {provider.domain} · {provider.issuer}
                          </p>
                        </div>
                        <div className="flex shrink-0 items-center gap-2">
                          <button
                            type="button"
                            onClick={() => setProviderDialog({ mode: "edit", provider })}
                            className={rowActionButton}
                          >
                            {t("org.edit")}
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              void runAction(
                                `delete:${provider.providerId}`,
                                () => actions.deleteProvider(provider.providerId),
                                t("org.providerRemoved", { name: provider.providerId }),
                              )
                            }
                            disabled={busyKey !== null}
                            aria-busy={deleteBusy}
                            className={rowDangerButton}
                          >
                            <Trash2 className="size-3.5" aria-hidden="true" />
                            {t(deleteBusy ? "settings.passkeys.removing" : "settings.remove")}
                          </button>
                        </div>
                      </div>

                      {provider.type === "oidc" ? (
                        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                          <CopyField label={t("org.redirectUri")} value={provider.redirectUri} />
                          <div className="space-y-1.5">
                            <p className="text-[13px] leading-5 text-muted-foreground">
                              {t("org.clientId")}
                            </p>
                            <p className="flex min-h-[2.875rem] items-center border border-border bg-muted/20 px-3 font-mono text-xs text-foreground">
                              {provider.oidcConfig?.clientIdLastFour ?? "****"}
                            </p>
                          </div>
                        </div>
                      ) : (
                        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                          <CopyField label={t("org.acsUrl")} value={provider.samlAcsUrl} />
                          <CopyField label={t("org.spMetadata")} value={provider.spMetadataUrl} />
                        </div>
                      )}

                      {!provider.domainVerified && (
                        <div className="space-y-3 border-s-2 border-amber-500 ps-4">
                          <div className="space-y-1">
                            <p className="text-sm font-medium text-foreground">
                              {t("org.verifyTitle")}
                            </p>
                            <p className="text-[13px] leading-5 text-muted-foreground text-pretty">
                              <Trans
                                id="org.verifyText"
                                values={{
                                  domain: (
                                    <span className="font-mono text-foreground">
                                      {domains.join(", ") || provider.domain}
                                    </span>
                                  ),
                                }}
                              />
                            </p>
                          </div>
                          {domains.map((domain) => (
                            <CopyField
                              key={domain}
                              label={
                                domains.length > 1
                                  ? `${t("org.txtName")} (${domain})`
                                  : t("org.txtName")
                              }
                              value={`${identifier}.${domain}`}
                            />
                          ))}
                          {verification?.token ? (
                            <CopyField
                              label={t("org.txtValue")}
                              value={`${identifier}=${verification.token}`}
                            />
                          ) : (
                            <p className="text-[13px] leading-5 text-muted-foreground">
                              {t("org.noToken")}
                            </p>
                          )}
                          <div className="flex flex-wrap gap-2">
                            <button
                              type="button"
                              onClick={() =>
                                void runAction(
                                  `verify:${provider.providerId}`,
                                  () => actions.verifyDomain(provider.providerId),
                                  t("org.verified", { domain: provider.domain }),
                                  "org.verifyError",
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
                              {t(verifyBusy ? "org.verifying" : "org.verify")}
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                void runAction(
                                  `token:${provider.providerId}`,
                                  () => actions.requestDomainVerification(provider.providerId),
                                  t("org.tokenCreated"),
                                )
                              }
                              disabled={busyKey !== null}
                              aria-busy={tokenBusy}
                              className={rowActionButton}
                            >
                              {t(tokenBusy ? "org.requesting" : "org.newToken")}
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

          <DashboardCard
            title={t("org.scim")}
            description={t("org.scimText")}
            action={
              isAdmin ? (
                <button
                  type="button"
                  onClick={() => setScimDialogOpen(true)}
                  className={`flex items-center gap-1.5 min-h-11 px-3.5 text-sm ${primaryButton}`}
                >
                  <Plus className="size-3.5" aria-hidden="true" />
                  {t("org.generateToken")}
                </button>
              ) : undefined
            }
          >
            {!isAdmin ? (
              <p className="text-sm text-muted-foreground">{t("org.adminOnly")}</p>
            ) : (
              <div className="space-y-4">
                <CopyField label={t("org.scimUrl")} value={data.scimBaseUrl} />
                {selected.scimConnections.length === 0 ? (
                  <p className="text-[13px] leading-5 text-muted-foreground text-pretty">
                    {t("org.noScim")}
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
                            <p className="text-[13px] leading-5 text-muted-foreground">
                              {t("org.scimStored")}
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={() =>
                              void runAction(
                                `scim:${connection.providerId}`,
                                () => actions.deleteScimConnection(connection.providerId),
                                t("org.scimRevoked", { name: connection.providerId }),
                              )
                            }
                            disabled={busyKey !== null}
                            aria-busy={revokeBusy}
                            className={rowDangerButton}
                          >
                            <Trash2 className="size-3.5" aria-hidden="true" />
                            {t(revokeBusy ? "settings.credentials.revoking" : "org.revokeToken")}
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}
                <p className="text-[13px] leading-5 text-foreground/70 text-pretty">
                  {t("org.scimNote")}
                </p>
              </div>
            )}
          </DashboardCard>

          {pendingRotations.length > 0 && (
            <DashboardCard
              title={t("org.rotations")}
              description={t("org.rotationsText")}
              bodyClassName="p-0 sm:p-0"
            >
              <div className="divide-y divide-border">
                {pendingRotations.map((rotation) => (
                  <div
                    key={rotation.id}
                    className="flex flex-wrap items-center justify-between gap-2 px-5 py-4 sm:px-6"
                  >
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-foreground">{rotation.projectName}</p>
                      <p className="text-[13px] leading-5 text-muted-foreground">
                        {rotation.revokedUserEmail ?? rotation.revokedUserId} ·{" "}
                        {t(
                          rotation.reason === "deactivated"
                            ? "org.deactivated"
                            : "org.deprovisioned",
                        )}{" "}
                        · {formatDate(rotation.requestedAt)}
                      </p>
                    </div>
                    <StatusLabel status={t("org.rotationQueued")} toneName="warning" />
                  </div>
                ))}
              </div>
            </DashboardCard>
          )}

          <DashboardCard
            title={t("team.members")}
            description={t("org.membersText")}
            bodyClassName="p-0 sm:p-0"
          >
            <div className="divide-y divide-border">
              {selected.members.map((member) => {
                const removeBusy = busyKey === `member:${member.id}`;
                return (
                  <div
                    key={member.id}
                    className="flex flex-wrap items-center justify-between gap-3 px-5 py-3 sm:px-6"
                  >
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                        <p className="truncate text-sm text-foreground">{member.name}</p>
                        <RoleBadge role={member.role} />
                        {member.banned && (
                          <StatusLabel status={t("org.deactivated")} toneName="danger" />
                        )}
                      </div>
                      <p className="truncate font-mono text-xs text-muted-foreground">
                        {member.email}
                      </p>
                    </div>
                    {isAdmin && (
                      <button
                        type="button"
                        onClick={() => setRemoveMemberTarget(member)}
                        disabled={busyKey !== null}
                        aria-busy={removeBusy}
                        className={rowDangerButton}
                      >
                        <UserMinus className="size-3.5" aria-hidden="true" />
                        {t("settings.remove")}
                      </button>
                    )}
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
