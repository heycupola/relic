"use client";

import { api, type Id } from "@repo/backend";
import { useMutation } from "convex/react";
import { Check, ExternalLink } from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { Dialog } from "@/components/dialog";
import { DotSpinner } from "@/components/dot-spinner";
import { OpenKeysForm } from "@/components/recovery/open-keys-form";
import { RecoveryCodePanel } from "@/components/recovery/recovery-code-panel";
import { NewPasswordForm } from "@/components/vault/new-password-form";
import { useIdleTimeout } from "@/hooks/useIdleTimeout";
import type { UnlockMethods } from "@/hooks/useUnlockMethods";
import { VAULT_IDLE_TIMEOUT_MS } from "@/hooks/useVaultSession";
import { useFormat } from "@/lib/format";
import { type MessageKey, Trans, useI18n } from "@/lib/i18n";
import { type OpenedKey, type PreparedRecoveryCode, prepareRecoveryCode } from "@/lib/recovery";
import { SITE_DOCS_URL } from "@/lib/site";
import {
  dangerButton,
  dialogForm,
  focusRing,
  primaryButton,
  rowActionButton,
  rowDangerButton,
  secondaryButton,
} from "@/lib/styles";
import type { VaultUserKeys } from "@/lib/vault-types";
import { RECOVERY_SECTION_ID, SettingsSection, StatusLabel, tone } from "./primitives";

type Task = "password" | "code" | "check" | "remove";

interface RecoveryCardProps {
  email: string;
  keys: VaultUserKeys | null;
  /** When the password or the keys changed last. */
  keysChangedAt: number | undefined;
  methods: UnlockMethods;
}

function Row({
  title,
  badge,
  detail,
  children,
}: {
  title: string;
  badge?: string;
  detail: ReactNode;
  children?: ReactNode;
}) {
  return (
    <li className="flex flex-col gap-3 py-3 last:pb-0 sm:flex-row sm:items-center sm:justify-between sm:gap-6">
      <div className="min-w-0">
        <p className="flex flex-wrap items-center gap-x-2 gap-y-1 font-medium text-foreground">
          {title}
          {badge && <StatusLabel status={badge} toneName="warning" />}
        </p>
        <p className="text-xs leading-5 text-pretty text-muted-foreground">{detail}</p>
      </div>
      {children && <div className="flex shrink-0 flex-wrap items-center gap-2">{children}</div>}
    </li>
  );
}

/** What opens the secrets of the account, and the forms to change it. */
export function RecoveryCard({ email, keys, keysChangedAt, methods }: RecoveryCardProps) {
  const { t } = useI18n();
  const { formatDate } = useFormat();
  const [task, setTask] = useState<Task | null>(null);
  const [passwordSaved, setPasswordSaved] = useState(false);
  const { recoveryCode, passkeys, passwordIsCode, signInPasskeys } = methods;
  const passkeyTotal = signInPasskeys?.length ?? 0;
  const listRef = useRef<HTMLUListElement>(null);

  // The section isn't there yet when the browser looks for the fragment of a link.
  useEffect(() => {
    if (window.location.hash === `#${RECOVERY_SECTION_ID}`) {
      listRef.current?.closest("section")?.scrollIntoView({ block: "start" });
    }
  }, []);

  const start = (next: Task) => {
    setPasswordSaved(false);
    setTask(next);
  };

  if (!keys) {
    return (
      <SettingsSection title={t("settings.recovery.title")} id={RECOVERY_SECTION_ID}>
        <p className="font-medium text-foreground">{t("settings.encryption.notReady")}</p>
        <p className="text-pretty">
          <Trans
            id="settings.encryption.choosePassword"
            values={{
              command: (
                <code dir="ltr" className="font-mono text-foreground">
                  relic
                </code>
              ),
              install: (
                <a
                  href={SITE_DOCS_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={`inline-flex items-center gap-1 text-ink underline-offset-4 hover:underline ${focusRing}`}
                >
                  {t("settings.encryption.install")}
                  <ExternalLink className="size-3" aria-hidden="true" />
                  <span className="sr-only"> {t("settings.newTab")}</span>
                </a>
              ),
            }}
          />
        </p>
      </SettingsSection>
    );
  }

  return (
    <SettingsSection
      title={t("settings.recovery.title")}
      id={RECOVERY_SECTION_ID}
      className="ph-no-capture scroll-mt-32 lg:scroll-mt-0"
    >
      <p className="text-pretty">{t("settings.recovery.description")}</p>
      <ul ref={listRef} className="divide-y divide-border border-t border-border">
        <Row
          title={t("vault.masterPassword")}
          detail={
            passwordSaved ? (
              <span role="status" className={tone.success}>
                {t("recovery.passwordSaved")}
              </span>
            ) : passwordIsCode ? (
              t("settings.recovery.passwordNone")
            ) : keysChangedAt ? (
              t("settings.recovery.passwordDate", { date: formatDate(keysChangedAt) })
            ) : null
          }
        >
          <button
            type="button"
            className={rowActionButton}
            aria-label={passwordIsCode ? undefined : t("settings.recovery.changeNamed")}
            onClick={() => start("password")}
          >
            {t(passwordIsCode ? "settings.recovery.setPassword" : "settings.recovery.change")}
          </button>
        </Row>

        <Row
          title={t("recovery.code")}
          badge={recoveryCode ? undefined : t("settings.recovery.notSet")}
          detail={
            recoveryCode
              ? t("settings.recovery.codeDate", { date: formatDate(recoveryCode.createdAt) })
              : t("settings.recovery.codeNone")
          }
        >
          {recoveryCode ? (
            <>
              <button
                type="button"
                className={rowActionButton}
                aria-label={t("settings.recovery.checkNamed")}
                onClick={() => start("check")}
              >
                {t("settings.recovery.check")}
              </button>
              <button
                type="button"
                className={rowActionButton}
                aria-label={t("settings.recovery.replaceNamed")}
                onClick={() => start("code")}
              >
                {t("settings.recovery.replace")}
              </button>
              {/* Without a master password, the code would go on to work as one. */}
              {!passwordIsCode && (
                <button
                  type="button"
                  className={rowDangerButton}
                  aria-label={t("settings.recovery.removeNamed")}
                  onClick={() => start("remove")}
                >
                  {t("settings.remove")}
                </button>
              )}
            </>
          ) : (
            <button type="button" className={rowActionButton} onClick={() => start("code")}>
              {t("settings.recovery.create")}
            </button>
          )}
        </Row>

        <Row
          title={t("settings.passkeys.title")}
          detail={
            passkeyTotal > 0
              ? t("settings.recovery.passkeysCount", {
                  count: passkeys.length,
                  total: passkeyTotal,
                })
              : t("settings.recovery.passkeysNone")
          }
        />
      </ul>

      <TaskDialog
        task={task}
        email={email}
        keys={keys}
        methods={methods}
        onClose={() => setTask(null)}
        onPasswordSaved={() => setPasswordSaved(true)}
      />
    </SettingsSection>
  );
}

interface TaskDialogProps extends Pick<RecoveryCardProps, "email" | "methods"> {
  task: Task | null;
  keys: VaultUserKeys;
  onClose: () => void;
  onPasswordSaved: () => void;
}

function TaskDialog({ task, onClose, ...props }: TaskDialogProps) {
  const [locked, setLocked] = useState(false);
  const close = () => {
    setLocked(false);
    onClose();
  };

  return (
    <Dialog open={task !== null} onClose={close} closeOnBackdrop={!locked}>
      {/* The steps live in here, so closing drops the open key and an unsaved code. */}
      {task && <TaskSteps {...props} task={task} onClose={close} onLockedChange={setLocked} />}
    </Dialog>
  );
}

function TaskSteps({
  task,
  email,
  keys,
  methods,
  onClose,
  onPasswordSaved,
  onLockedChange,
}: TaskDialogProps & {
  task: Task;
  /** A click beside the dialog must not throw away a code on screen or a request on its way. */
  onLockedChange: (locked: boolean) => void;
}) {
  const { t } = useI18n();
  const [opened, setOpened] = useState<OpenedKey | null>(null);
  const [prepared, setPrepared] = useState<PreparedRecoveryCode | null>(null);
  const [valid, setValid] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<MessageKey | null>(null);
  const removeMethod = useMutation(api.unlockMethod.remove);
  // An open key must not wait for a person who left. A new code stays: they may be writing it down.
  useIdleTimeout(task === "password" && opened !== null, VAULT_IDLE_TIMEOUT_MS, onClose);
  const content = useRef<HTMLDivElement>(null);
  const step = valid ? "valid" : opened ? "opened" : "start";

  // The dialog sets the focus when it opens; each later step takes it from a form that is gone.
  useEffect(() => {
    if (step === "start") return;
    const field = content.current?.querySelector<HTMLElement>('input:not([type="checkbox"])');
    (field ?? content.current?.querySelector("h2"))?.focus();
  }, [step]);

  // The row changes under the dialog as soon as a code is saved, and its title must not.
  const [replaces] = useState(methods.recoveryCode !== null);

  const run = async (work: () => Promise<unknown>, failure: MessageKey) => {
    setBusy(true);
    onLockedChange(true);
    setError(null);
    try {
      await work();
      onClose();
    } catch {
      setError(failure);
      setBusy(false);
      onLockedChange(prepared !== null);
    }
  };

  const open = async (key: OpenedKey) => {
    if (task === "check") {
      setValid(true);
      return;
    }
    if (task === "code") {
      setPrepared(await prepareRecoveryCode(key.privateKey, keys.publicKey));
      onLockedChange(true);
    }
    setOpened(key);
  };

  const title: MessageKey =
    task === "password"
      ? "recovery.resetTitle"
      : task === "check"
        ? "settings.recovery.checkNamed"
        : task === "remove"
          ? "settings.recovery.removeTitle"
          : prepared
            ? "recovery.codeTitle"
            : replaces
              ? "settings.recovery.replaceNamed"
              : "recovery.createCode";
  const text: MessageKey =
    task === "password"
      ? opened
        ? "recovery.resetText"
        : "settings.recovery.changeText"
      : task === "check"
        ? "settings.recovery.checkText"
        : task === "remove"
          ? "settings.recovery.removeText"
          : prepared
            ? "recovery.codeText"
            : replaces
              ? "settings.recovery.replaceText"
              : "settings.recovery.createText";

  return (
    <div ref={content} className={`ph-no-capture space-y-5 p-5 ${dialogForm}`}>
      <div className="space-y-2">
        <h2 tabIndex={-1} className="outline-none text-lg font-medium tracking-tight">
          {t(title)}
        </h2>
        <p className="text-sm leading-relaxed text-pretty text-foreground/70">{t(text)}</p>
      </div>

      {task === "remove" ? (
        <>
          {error && (
            <p role="alert" className={`text-sm ${tone.danger}`}>
              {t(error)}
            </p>
          )}
          <div className="flex flex-col gap-3 sm:flex-row">
            <button
              type="button"
              disabled={busy}
              onClick={onClose}
              className={`min-h-11 flex-1 px-5 text-sm ${secondaryButton}`}
            >
              {t("common.cancel")}
            </button>
            <button
              type="button"
              disabled={busy || !methods.recoveryCode}
              aria-busy={busy}
              onClick={() => {
                const id = methods.recoveryCode?.id;
                if (id) {
                  void run(
                    () => removeMethod({ id: id as Id<"unlockMethod"> }),
                    "settings.recovery.failed",
                  );
                }
              }}
              className={`min-h-11 flex-1 px-5 text-sm ${dangerButton}`}
            >
              {busy && <DotSpinner inline />}
              {t(busy ? "settings.passkeys.removing" : "settings.remove")}
            </button>
          </div>
        </>
      ) : valid ? (
        <>
          <p role="status" className={`flex items-center gap-2 text-sm ${tone.success}`}>
            <Check className="size-4 shrink-0" aria-hidden="true" />
            {t("settings.recovery.checkValid")}
          </p>
          <button
            type="button"
            onClick={onClose}
            className={`min-h-11 w-full px-5 text-sm ${primaryButton}`}
          >
            {t("common.close")}
          </button>
        </>
      ) : prepared && opened ? (
        <RecoveryCodePanel
          code={prepared.code}
          email={email}
          confirmLabel={t("recovery.finish")}
          busyLabel={t("settings.saving")}
          busy={busy}
          error={error && t(error)}
          onCancel={onClose}
          onConfirm={() =>
            run(() => methods.saveRecoveryCode(opened, prepared), "recovery.errorSaveCode")
          }
        />
      ) : opened ? (
        <NewPasswordForm
          label={t("recovery.newPassword")}
          submitLabel={t("recovery.savePassword")}
          busyLabel={t("settings.saving")}
          busy={busy}
          error={error ? t(error) : ""}
          onSubmit={(password) =>
            void run(async () => {
              await methods.resetPassword(opened, password);
              onPasswordSaved();
            }, "recovery.errorReset")
          }
        >
          <button
            type="button"
            disabled={busy}
            onClick={onClose}
            className={`min-h-11 px-5 text-sm ${secondaryButton}`}
          >
            {t("common.cancel")}
          </button>
        </NewPasswordForm>
      ) : (
        <OpenKeysForm
          keys={keys}
          methods={
            // Only the code counts here, also when it stands in for a password.
            task === "check" ? { ...methods, passkeys: [], passwordIsCode: true } : methods
          }
          submitLabel={t(
            task === "check" ? "settings.recovery.check" : "settings.recovery.continue",
          )}
          onOpen={open}
          onCancel={onClose}
        />
      )}
    </div>
  );
}
