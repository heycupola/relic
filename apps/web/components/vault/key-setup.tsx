"use client";

import { api } from "@repo/backend";
import { useMutation } from "convex/react";
import { ArrowRight, ShieldCheck } from "lucide-react";
import { useRef, useState } from "react";
import { DashboardCard } from "@/components/dashboard/primitives";
import { DotSpinner } from "@/components/dot-spinner";
import { RecoveryCodePanel } from "@/components/recovery/recovery-code-panel";
import { useIdleTimeout } from "@/hooks/useIdleTimeout";
import type { UnlockMethods } from "@/hooks/useUnlockMethods";
import { VAULT_IDLE_TIMEOUT_MS } from "@/hooks/useVaultSession";
import { type MessageKey, useI18n } from "@/lib/i18n";
import {
  canUsePasskeys,
  createPasskeyWithPrf,
  getPasskeyPrf,
  type PasskeyPrfResult,
} from "@/lib/passkey-unlock";
import {
  createKeysWithPassword,
  createKeysWithRecoveryCode,
  type NewAccountKeys,
  passkeyErrorKey,
  type PreparedRecoveryCode,
  prepareRecoveryCode,
} from "@/lib/recovery";
import { focusRing, rowActionButton, secondaryButton } from "@/lib/styles";
import type { VaultUserKeys } from "@/lib/vault-types";
import { vaultErrorMessage } from "@/lib/vault-errors";
import { NewPasswordForm } from "./new-password-form";

export interface VaultUser {
  id: string;
  email: string;
}

/**
 * Keeps the setup on the page after the keys are saved, until its last step is done. Without
 * this, the new keys would replace the setup before the person has a recovery code.
 */
export function useKeySetup(hasKeys: boolean) {
  const [active, setActive] = useState(false);
  return { visible: !hasKeys || active, setActive };
}

type Passkey = Extract<PasskeyPrfResult, { status: "ok" }>;

/** Everything here is in page memory only. */
interface Draft extends NewAccountKeys {
  recovery: PreparedRecoveryCode;
  /** Set when there is no master password. */
  passkey?: Passkey;
}

interface KeySetupProps {
  user: VaultUser;
  /** Null until this setup, or another tab, has saved the first keys. */
  userKeys: VaultUserKeys | null;
  methods: UnlockMethods;
  setActive: (active: boolean) => void;
  /** Gets the new key to open the vault with, or null when the person must unlock it. */
  onFinished: (privateKey: CryptoKey | null) => void;
}

const choice = `group flex w-full flex-1 flex-col items-start gap-1.5 border border-border p-5 text-start transition-colors hover:border-foreground/40 hover:bg-muted/30 disabled:cursor-not-allowed disabled:opacity-50 ${focusRing}`;

/**
 * First-time key setup for accounts that have not used the CLI. The keys are made in this page and
 * only encrypted copies leave it.
 *
 * With a master password, the keys are saved first and the recovery code can follow or not. With
 * a passkey, nothing is saved until the person has the recovery code, and the first request
 * stores keys that the code opens by itself. So a failure at any point leaves a way in.
 */
export function KeySetup({ user, userKeys, methods, setActive, onFinished }: KeySetupProps) {
  const { t } = useI18n();
  const storeUserKeys = useMutation(api.userKey.storeUserKeys);
  const [step, setStep] = useState<"choose" | "password">("choose");
  const [draft, setDraft] = useState<Draft | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [askAgain, setAskAgain] = useState<string | null>(null);
  const [offerNew, setOfferNew] = useState(false);
  const storedRef = useRef<string | null>(null);

  const withPasskeys = canUsePasskeys();
  const existing = methods.signInPasskeys ?? [];

  const finish = (privateKey: CryptoKey | null) => {
    setDraft(null);
    setActive(false);
    onFinished(privateKey);
  };

  useIdleTimeout(!!draft && !draft.passkey, VAULT_IDLE_TIMEOUT_MS, () => finish(null));

  const store = async (keys: VaultUserKeys) => {
    // An answer can get lost after the keys were saved. Then the account has them already.
    if (storedRef.current === keys.publicKey || userKeys?.publicKey === keys.publicKey) return;
    setActive(true);
    try {
      await storeUserKeys(keys);
      storedRef.current = keys.publicKey;
    } catch (cause) {
      setActive(false);
      throw cause;
    }
  };

  const choosePasskey = async (createNew: boolean) => {
    if (busy) return;
    setBusy(true);
    setError("");
    setOfferNew(false);
    const result = askAgain
      ? await getPasskeyPrf([{ credentialId: askAgain }])
      : createNew || existing.length === 0
        ? await createPasskeyWithPrf()
        : await getPasskeyPrf(existing);
    if (result.status === "ask_again") {
      setAskAgain(result.credentialId);
    } else if (result.status !== "ok") {
      setError(t(passkeyErrorKey(result)));
      if (result.status === "unsupported") {
        setAskAgain(null);
        setOfferNew(!createNew && !askAgain && existing.length > 0);
      }
    } else {
      try {
        setDraft({ ...(await createKeysWithRecoveryCode()), passkey: result });
      } catch {
        setError(t("vault.errorKeys"));
      }
    }
    setBusy(false);
  };

  const choosePassword = async (password: string) => {
    setBusy(true);
    setError("");
    let created: NewAccountKeys;
    try {
      created = await createKeysWithPassword(password);
      await store(created.keys);
    } catch (cause) {
      setError(vaultErrorMessage(cause, t("vault.errorKeys")));
      setBusy(false);
      return;
    }
    try {
      const recovery = await prepareRecoveryCode(created.privateKey, created.keys.publicKey);
      setDraft({ ...created, recovery });
    } catch {
      // The password opens the keys, and the vault offers a code again.
      finish(created.privateKey);
    }
    setBusy(false);
  };

  const confirmCode = async () => {
    if (!draft || busy) return;
    const { keys, privateKey, recovery, passkey } = draft;
    setBusy(true);
    setError("");
    try {
      await store(keys);
    } catch (cause) {
      setError(vaultErrorMessage(cause, t("vault.errorKeys")));
      setBusy(false);
      return;
    }
    try {
      await methods.saveRecoveryCode(
        { privateKey, openedWith: passkey ? "recovery_code" : "password" },
        recovery,
      );
      if (passkey) await methods.savePasskey(privateKey, passkey, keys.publicKey);
      finish(privateKey);
    } catch {
      setError(t(passkey ? "recovery.errorSetup" : "recovery.errorSaveCode"));
    }
    setBusy(false);
  };

  if (draft) {
    return (
      <DashboardCard
        title={t("recovery.codeTitle")}
        description={t(draft.passkey ? "recovery.setupCodeText" : "recovery.codeText")}
        className="ph-no-capture"
      >
        <RecoveryCodePanel
          className="max-w-xl"
          code={draft.recovery.code}
          email={user.email}
          onConfirm={confirmCode}
          confirmLabel={t("recovery.finish")}
          busyLabel={t("settings.saving")}
          busy={busy}
          error={error}
          cancelLabel={t(draft.passkey ? "common.back" : "recovery.notNow")}
          onCancel={
            // Once keys are saved behind this code, there is no way back.
            draft.passkey
              ? storedRef.current
                ? undefined
                : () => {
                    setDraft(null);
                    setError("");
                  }
              : () => finish(draft.privateKey)
          }
        />
      </DashboardCard>
    );
  }

  const note = (
    <span className="flex items-center gap-1.5">
      <ShieldCheck className="size-3.5 shrink-0" aria-hidden="true" />
      {t("vault.keysNote")}
    </span>
  );

  if (step === "password" || !withPasskeys) {
    return (
      <DashboardCard
        title={t("vault.createPassword")}
        description={t("recovery.passwordText")}
        className="ph-no-capture"
        footer={note}
      >
        <NewPasswordForm
          className="max-w-xl"
          label={t("vault.masterPassword")}
          submitLabel={t("common.continue")}
          busyLabel={t("vault.creatingKeys")}
          busy={busy}
          error={error}
          onSubmit={(password) => void choosePassword(password)}
        >
          {withPasskeys && (
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                setStep("choose");
                setError("");
              }}
              className={`min-h-11 px-5 text-sm ${secondaryButton}`}
            >
              {t("common.back")}
            </button>
          )}
        </NewPasswordForm>
      </DashboardCard>
    );
  }

  const options: { title: MessageKey; text: MessageKey; onClick: () => void }[] = [
    {
      title: "recovery.passkey",
      text: "recovery.passkeyText",
      onClick: () => void choosePasskey(false),
    },
    {
      title: "vault.masterPassword",
      text: "recovery.passwordText",
      onClick: () => {
        setStep("password");
        setError("");
        setOfferNew(false);
      },
    },
  ];

  return (
    <DashboardCard
      title={t("vault.keysTitle")}
      description={t("recovery.setupText")}
      className="ph-no-capture"
      footer={note}
    >
      <div className="max-w-3xl space-y-4">
        <div className="flex flex-col gap-3 sm:flex-row">
          {options.map(({ title, text, onClick }, index) => (
            <button
              key={title}
              type="button"
              onClick={onClick}
              disabled={busy || methods.signInPasskeys === null}
              aria-busy={index === 0 && busy}
              className={choice}
            >
              <span className="flex w-full items-center justify-between gap-3 text-sm font-medium">
                {t(title)}
                {index === 0 && busy ? (
                  <DotSpinner shape="lock" />
                ) : (
                  <ArrowRight
                    className="size-4 text-muted-foreground transition-colors group-hover:text-foreground rtl:rotate-180"
                    aria-hidden="true"
                  />
                )}
              </span>
              <span className="text-sm leading-relaxed text-pretty text-foreground/65">
                {t(text)}
              </span>
            </button>
          ))}
        </div>
        {askAgain && !error && !busy && (
          <div className="flex flex-wrap items-center gap-3">
            <p role="status" className="text-sm text-foreground/75">
              {t("recovery.askAgain")}
            </p>
            <button
              type="button"
              onClick={() => void choosePasskey(false)}
              className={rowActionButton}
            >
              {t("common.continue")}
            </button>
          </div>
        )}
        {error && (
          <p role="alert" className="text-sm text-red-700 dark:text-red-400">
            {error}
          </p>
        )}
        {offerNew && (
          <button
            type="button"
            onClick={() => void choosePasskey(true)}
            className={rowActionButton}
          >
            {t("recovery.newPasskey")}
          </button>
        )}
      </div>
    </DashboardCard>
  );
}
