"use client";

import { api, type Id } from "@repo/backend";
import { useMutation, useQuery } from "convex/react";
import { type FormEvent, type ReactNode, useEffect, useId, useRef, useState } from "react";
import { DotSpinner } from "@/components/dot-spinner";
import { OpenKeysForm } from "@/components/recovery/open-keys-form";
import { StatusBox } from "@/components/status-box";
import { useIdleTimeout } from "@/hooks/useIdleTimeout";
import type { UnlockMethods } from "@/hooks/useUnlockMethods";
import { VAULT_IDLE_TIMEOUT_MS } from "@/hooks/useVaultSession";
import {
  type DeviceMatch,
  type DeviceRequest,
  findDeviceRequest,
  sealForRequest,
} from "@/lib/device-approval";
import { useFormat } from "@/lib/format";
import { type MessageKey, Trans, useI18n } from "@/lib/i18n";
import type { OpenedKey } from "@/lib/recovery";
import { SITE_DOCS_URL } from "@/lib/site";
import { focusRing, primaryButton, rowDangerButton, secondaryButton } from "@/lib/styles";
import type { VaultUserKeys } from "@/lib/vault-types";
import { dashboardInput, tone } from "./primitives";

const UNLOCK_COMMAND = "relic unlock --device";

interface DeviceApprovalProps {
  /** The code from the link that opened the page. */
  linkCode: string | null;
  keys: VaultUserKeys | null;
  methods: UnlockMethods;
  requests: DeviceRequest[];
}

function useNow(everyMs: number): number {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), everyMs);
    return () => window.clearInterval(timer);
  }, [everyMs]);
  return now;
}

function Command({ children }: { children: string }) {
  return (
    <code dir="ltr" className="font-mono text-foreground">
      {children}
    </code>
  );
}

function Screen({
  title,
  text,
  children,
}: {
  title: MessageKey;
  text?: ReactNode;
  children?: ReactNode;
}) {
  const { t } = useI18n();
  const heading = useRef<HTMLHeadingElement>(null);
  // Each step replaces the button that led to it.
  useEffect(() => heading.current?.focus({ preventScroll: true }), []);

  return (
    <section className="space-y-6">
      <div className="space-y-2">
        <h2
          ref={heading}
          tabIndex={-1}
          className="text-2xl leading-tight font-medium tracking-tight text-balance outline-none"
        >
          {t(title)}
        </h2>
        {text && (
          <p className="text-sm leading-relaxed text-pretty wrap-anywhere text-foreground/70">
            {text}
          </p>
        )}
      </div>
      {children}
    </section>
  );
}

/**
 * Lets another device of the person have the private key. The person sees which device asks and
 * its code before anything can be approved, also when a link brought the code: a link may come
 * from somebody else.
 */
export function DeviceApproval({ linkCode, keys, methods, requests }: DeviceApprovalProps) {
  const now = useNow(5_000);
  const [code, setCode] = useState(linkCode);
  /** Undefined while the codes of the requests are computed. */
  const [match, setMatch] = useState<DeviceMatch | null | undefined>(linkCode ? undefined : null);
  const [outcome, setOutcome] = useState<"approved" | "denied" | null>(null);
  const [sending, setSending] = useState(false);
  const status = useQuery(
    api.deviceLink.get,
    match ? { id: match.request.id as Id<"deviceLink"> } : "skip",
  );
  const waiting = requests.filter((request) => request.expiresAt > now);

  const accountPublicKey = keys?.publicKey;

  useEffect(() => {
    // A match stays: the request leaves the list as soon as it is answered.
    if (!code || match || !accountPublicKey) return;
    let current = true;
    findDeviceRequest(requests, code, accountPublicKey).then(
      (found) => {
        if (current) setMatch(found);
      },
      () => {
        if (current) setMatch(null);
      },
    );
    return () => {
      current = false;
    };
  }, [code, match, requests, accountPublicKey]);

  if (!keys) return <NoKeys />;

  if (match) {
    const { request } = match;
    const name = <bdi className="font-medium text-foreground">{request.deviceName}</bdi>;
    if (outcome) {
      return (
        <Screen
          key={outcome}
          title={outcome === "approved" ? "unlockDevice.approvedTitle" : "unlockDevice.deniedTitle"}
          text={
            <Trans
              id={outcome === "approved" ? "unlockDevice.approvedText" : "unlockDevice.deniedText"}
              values={{ name }}
            />
          }
        />
      );
    }
    // An answer on its way changes the status before it is confirmed here.
    if (!sending) {
      if (status && status.status !== "pending") {
        return (
          <Screen
            key="answered"
            title="unlockDevice.answeredTitle"
            text={<Trans id="unlockDevice.answeredText" />}
          />
        );
      }
      if (status === null || request.expiresAt <= now) {
        return (
          <Screen
            key="expired"
            title="unlockDevice.expiredTitle"
            text={
              <Trans
                id="unlockDevice.expiredText"
                values={{ command: <Command>{UNLOCK_COMMAND}</Command> }}
              />
            }
          />
        );
      }
    }
    return (
      <Review
        match={match}
        fromLink={code === linkCode}
        now={now}
        keys={keys}
        methods={methods}
        onSendingChange={setSending}
        onOutcome={setOutcome}
      />
    );
  }

  return (
    <FindRequest
      waiting={waiting}
      now={now}
      searching={match === undefined}
      problem={
        code && match === null
          ? code === linkCode
            ? "unlockDevice.linkNoMatch"
            : "unlockDevice.noMatch"
          : null
      }
      onCode={(next) => {
        setMatch(undefined);
        setCode(next);
      }}
    />
  );
}

function NoKeys() {
  const { t } = useI18n();
  return (
    <Screen
      title="settings.encryption.notReady"
      text={
        <Trans
          id="settings.encryption.choosePassword"
          values={{
            command: <Command>relic</Command>,
            install: (
              <a
                href={SITE_DOCS_URL}
                target="_blank"
                rel="noopener noreferrer"
                className={`text-ink underline-offset-4 hover:underline ${focusRing}`}
              >
                {t("settings.encryption.install")}
                <span className="sr-only"> {t("settings.newTab")}</span>
              </a>
            ),
          }}
        />
      }
    />
  );
}

interface FindRequestProps {
  waiting: DeviceRequest[];
  now: number;
  searching: boolean;
  problem: MessageKey | null;
  onCode: (code: string) => void;
}

function FindRequest({ waiting, now, searching, problem, onCode }: FindRequestProps) {
  const { t } = useI18n();
  const { formatTimeAgo } = useFormat();
  const inputId = useId();
  const [input, setInput] = useState("");

  if (waiting.length === 0) {
    return (
      <Screen
        key="empty"
        title="unlockDevice.emptyTitle"
        text={
          <Trans
            id="unlockDevice.emptyText"
            values={{ command: <Command>{UNLOCK_COMMAND}</Command> }}
          />
        }
      >
        {problem && <StatusBox variant="warning">{t(problem)}</StatusBox>}
      </Screen>
    );
  }

  return (
    <Screen key="enter" title="unlockDevice.enterTitle">
      <form
        className="space-y-5"
        onSubmit={(event: FormEvent) => {
          event.preventDefault();
          if (input.trim() && !searching) onCode(input);
        }}
      >
        <div className="space-y-1.5">
          <label htmlFor={inputId} className="block text-sm text-foreground/70">
            {t("unlockDevice.code")}
          </label>
          <input
            id={inputId}
            dir="ltr"
            value={input}
            onChange={(event) => setInput(event.target.value)}
            placeholder="XXXX-XXXX-XXXX"
            maxLength={24}
            autoComplete="off"
            autoCapitalize="characters"
            autoCorrect="off"
            spellCheck={false}
            aria-invalid={!!problem}
            aria-describedby={problem ? `${inputId}-error` : undefined}
            className={`${dashboardInput} min-h-12 font-mono uppercase`}
          />
          {problem && (
            <p id={`${inputId}-error`} role="alert" className={`text-sm ${tone.danger}`}>
              {t(problem)}
            </p>
          )}
        </div>
        <button
          type="submit"
          disabled={!input.trim() || searching}
          aria-busy={searching}
          className={`inline-flex min-h-11 w-full items-center justify-center gap-2 px-5 text-sm sm:w-auto ${primaryButton}`}
        >
          {searching && <DotSpinner shape="lock" />}
          {t("settings.recovery.continue")}
        </button>
      </form>

      <div>
        <h3 className="border-b border-border pb-2 text-sm text-muted-foreground">
          {t("unlockDevice.waiting")}
        </h3>
        <ul className="divide-y divide-border">
          {waiting.map((request) => (
            <li key={request.id} className="flex items-center justify-between gap-4 py-3">
              <div className="min-w-0">
                <p className="text-sm font-medium wrap-anywhere">
                  <bdi>{request.deviceName}</bdi>
                </p>
                <p className="text-xs leading-5 text-muted-foreground">
                  {formatTimeAgo(request.createdAt, now)}
                </p>
              </div>
              <DenyButton
                request={request}
                className={rowDangerButton}
                label={t("unlockDevice.denyNamed", { name: request.deviceName })}
              />
            </li>
          ))}
        </ul>
      </div>
    </Screen>
  );
}

function DenyButton({
  request,
  className,
  label,
  disabled,
  onSendingChange,
  onDenied,
}: {
  request: DeviceRequest;
  className: string;
  label?: string;
  disabled?: boolean;
  onSendingChange?: (sending: boolean) => void;
  onDenied?: () => void;
}) {
  const { t } = useI18n();
  const deny = useMutation(api.deviceLink.deny);
  const [state, setState] = useState<"idle" | "busy" | "failed">("idle");

  const handleClick = async () => {
    setState("busy");
    onSendingChange?.(true);
    try {
      await deny({ id: request.id as Id<"deviceLink"> });
      onDenied?.();
      setState("idle");
    } catch {
      setState("failed");
    } finally {
      onSendingChange?.(false);
    }
  };

  return (
    <button
      type="button"
      onClick={() => void handleClick()}
      disabled={disabled || state === "busy"}
      aria-busy={state === "busy"}
      aria-label={label}
      className={className}
    >
      {state === "busy" && <DotSpinner shape="atom" className="size-3.5" />}
      {t(state === "failed" ? "settings.passkeys.retry" : "unlockDevice.deny")}
    </button>
  );
}

interface ReviewProps {
  match: DeviceMatch;
  fromLink: boolean;
  now: number;
  keys: VaultUserKeys;
  methods: UnlockMethods;
  onSendingChange: (sending: boolean) => void;
  onOutcome: (outcome: "approved" | "denied") => void;
}

/** Compare, unlock, approve. What is approved stays on screen the whole time. */
function Review({
  match: { code, request },
  fromLink,
  now,
  keys,
  methods,
  onSendingChange,
  onOutcome,
}: ReviewProps) {
  const { t } = useI18n();
  const { formatTimeAgo } = useFormat();
  const approve = useMutation(api.deviceLink.approve);
  const [compared, setCompared] = useState(false);
  const [opened, setOpened] = useState<OpenedKey | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  useIdleTimeout(opened !== null, VAULT_IDLE_TIMEOUT_MS, () => setOpened(null));

  const handleApprove = async () => {
    if (!opened || busy) return;
    setBusy(true);
    setFailed(false);
    onSendingChange(true);
    try {
      const sealedPrivateKey = await sealForRequest(
        opened.privateKey,
        keys.publicKey,
        request,
        code,
      );
      await approve({ id: request.id as Id<"deviceLink">, sealedPrivateKey });
      onOutcome("approved");
    } catch {
      setFailed(true);
      setBusy(false);
    } finally {
      onSendingChange(false);
    }
  };

  const denyButton = (
    <DenyButton
      request={request}
      disabled={busy}
      onSendingChange={onSendingChange}
      onDenied={() => onOutcome("denied")}
      className={`inline-flex min-h-11 items-center justify-center gap-2 px-5 text-sm ${secondaryButton}`}
    />
  );
  const mainButton = `inline-flex min-h-11 items-center justify-center gap-2 px-5 text-sm ${primaryButton}`;
  // As in the form of the second step, so that the buttons stay where they are.
  const actions = "flex flex-col gap-3 sm:flex-row-reverse sm:justify-end";

  return (
    <Screen title="unlockDevice.reviewTitle">
      <dl className="divide-y divide-border border border-border text-sm">
        <div className="grid gap-0.5 px-4 py-3 sm:grid-cols-[7rem_minmax(0,1fr)] sm:gap-4">
          <dt className="text-muted-foreground">{t("unlockDevice.device")}</dt>
          <dd className="font-medium wrap-anywhere">
            <bdi>{request.deviceName}</bdi>
          </dd>
        </div>
        <div className="grid gap-0.5 px-4 py-3 sm:grid-cols-[7rem_minmax(0,1fr)] sm:gap-4">
          <dt className="text-muted-foreground">{t("unlockDevice.asked")}</dt>
          <dd>{formatTimeAgo(request.createdAt, now)}</dd>
        </div>
        <div className="grid gap-0.5 px-4 py-3 sm:grid-cols-[7rem_minmax(0,1fr)] sm:items-center sm:gap-4">
          <dt className="text-muted-foreground">{t("unlockDevice.code")}</dt>
          <dd className="font-mono text-xl font-medium tracking-wide">
            <bdi dir="ltr" translate="no">
              {code}
            </bdi>
          </dd>
        </div>
      </dl>

      <StatusBox variant="warning">{t("unlockDevice.warning")}</StatusBox>

      {!compared ? (
        <div className="space-y-4">
          <p className="text-sm text-pretty text-foreground/70">{t("unlockDevice.compare")}</p>
          <div className={actions}>
            <button type="button" onClick={() => setCompared(true)} className={mainButton}>
              {t(fromLink ? "unlockDevice.same" : "settings.recovery.continue")}
            </button>
            {denyButton}
          </div>
        </div>
      ) : !opened ? (
        <div className="space-y-4">
          <p className="text-sm text-pretty text-foreground/70">{t("unlockDevice.openText")}</p>
          <OpenKeysForm
            keys={keys}
            methods={methods}
            submitLabel={t("vault.unlock")}
            onOpen={setOpened}
            otherAction={denyButton}
          />
        </div>
      ) : (
        <div className="space-y-4">
          <p className="text-sm text-pretty text-foreground/70">{t("unlockDevice.approveText")}</p>
          {failed && (
            <p role="alert" className={`text-sm ${tone.danger}`}>
              {t("settings.recovery.failed")}
            </p>
          )}
          <div className={actions}>
            <button
              type="button"
              onClick={() => void handleApprove()}
              disabled={busy}
              aria-busy={busy}
              className={mainButton}
            >
              {busy && <DotSpinner shape="lock" />}
              {t(busy ? "unlockDevice.approving" : "unlockDevice.approve")}
            </button>
            {denyButton}
          </div>
        </div>
      )}
    </Screen>
  );
}
