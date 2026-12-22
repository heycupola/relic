"use client";

import { Check, Circle, Eye, EyeOff, LoaderCircle, ShieldCheck } from "lucide-react";
import { useId, useState } from "react";
import { DashboardCard } from "@/components/dashboard/primitives";
import { vaultErrorMessage } from "@/lib/vault-errors";
import { focusRing, primaryButton } from "@/lib/styles";
import type { VaultUserKeys } from "@/lib/vault-types";

const REQUIREMENTS = [
  { id: "length", label: "At least 8 characters", test: (value: string) => value.length >= 8 },
  { id: "upper", label: "One uppercase letter", test: (value: string) => /[A-Z]/.test(value) },
  { id: "lower", label: "One lowercase letter", test: (value: string) => /[a-z]/.test(value) },
  { id: "number", label: "One number", test: (value: string) => /[0-9]/.test(value) },
  {
    id: "special",
    label: "One special character (!@#$%^&*…)",
    test: (value: string) => /[!@#$%^&*()_+\-=[\]{};':"\\|,.<>/?`~]/.test(value),
  },
] as const;

interface MasterPasswordSetupProps {
  title?: string;
  description?: string;
  onCreate: (password: string) => Promise<VaultUserKeys>;
  onCreated?: (password: string, keys: VaultUserKeys) => Promise<void> | void;
}

/**
 * First-time key setup for accounts that have not used the CLI.
 * Generates RSA keys in the browser, protects the private key with Argon2id + AES-GCM,
 * and sends only the encrypted payload to the server.
 */
export function MasterPasswordSetup({
  title = "Create your master password",
  description = "Your master password encrypts your keys on this device. Relic never sees it, and there is no way to recover it if you forget it.",
  onCreate,
  onCreated,
}: MasterPasswordSetupProps) {
  const passwordId = useId();
  const confirmId = useId();
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const valid = REQUIREMENTS.every((requirement) => requirement.test(password));
  const matches = confirm.length > 0 && confirm === password;
  const canSubmit = valid && matches && !busy;

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!canSubmit) return;

    setBusy(true);
    setError("");

    let keys: VaultUserKeys;
    try {
      keys = await onCreate(password);
    } catch (err) {
      setError(vaultErrorMessage(err, "Couldn't create your encryption keys. Please try again."));
      setBusy(false);
      return;
    }

    setPassword("");
    setConfirm("");
    setBusy(false);

    if (onCreated) {
      try {
        await onCreated(password, keys);
      } catch {
        // The keys exist now; the unlock screen lets the user retry with the same password.
      }
    }
  };

  return (
    <DashboardCard
      title={title}
      description={description}
      className="ph-no-capture"
      footer={
        <span className="flex items-center gap-1.5">
          <ShieldCheck className="size-3.5" aria-hidden="true" />
          Keys are generated in your browser with WebCrypto. Only encrypted data is sent to Relic.
        </span>
      }
    >
      <form onSubmit={(event) => void handleSubmit(event)} className="space-y-4">
        <div className="space-y-1.5">
          <label htmlFor={passwordId} className="block text-sm text-foreground/70">
            Master password
          </label>
          <div className="relative">
            <input
              id={passwordId}
              type={showPassword ? "text" : "password"}
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              autoComplete="new-password"
              autoCapitalize="off"
              spellCheck={false}
              disabled={busy}
              className="w-full border border-border bg-background p-2.5 pr-11 text-sm text-foreground placeholder:text-muted-foreground transition-colors hover:border-foreground/50 focus:border-foreground focus:outline-none disabled:opacity-50"
            />
            <button
              type="button"
              onClick={() => setShowPassword((value) => !value)}
              aria-label={showPassword ? "Hide master password" : "Show master password"}
              aria-pressed={showPassword}
              className={`absolute top-1/2 right-1.5 -translate-y-1/2 p-1.5 text-muted-foreground transition-colors hover:text-foreground ${focusRing}`}
            >
              {showPassword ? (
                <EyeOff className="size-4" aria-hidden="true" />
              ) : (
                <Eye className="size-4" aria-hidden="true" />
              )}
            </button>
          </div>
        </div>

        <div className="space-y-1.5">
          <label htmlFor={confirmId} className="block text-sm text-foreground/70">
            Confirm password
          </label>
          <input
            id={confirmId}
            type={showPassword ? "text" : "password"}
            value={confirm}
            onChange={(event) => setConfirm(event.target.value)}
            autoComplete="new-password"
            autoCapitalize="off"
            spellCheck={false}
            disabled={busy}
            aria-invalid={confirm.length > 0 && !matches}
            aria-describedby={confirm.length > 0 && !matches ? `${confirmId}-hint` : undefined}
            className="w-full border border-border bg-background p-2.5 text-sm text-foreground transition-colors hover:border-foreground/50 focus:border-foreground focus:outline-none disabled:opacity-50"
          />
          {confirm.length > 0 && !matches && (
            <p id={`${confirmId}-hint`} className="text-xs text-red-700 dark:text-red-400">
              Passwords don&apos;t match.
            </p>
          )}
        </div>

        <ul className="grid grid-cols-1 gap-1.5 border border-border bg-muted/20 p-3 sm:grid-cols-2">
          {REQUIREMENTS.map((requirement) => {
            const met = requirement.test(password);
            return (
              <li
                key={requirement.id}
                className={`flex items-center gap-1.5 text-xs ${
                  met ? "text-foreground" : "text-muted-foreground"
                }`}
              >
                {met ? (
                  <Check
                    className="size-3.5 text-green-700 dark:text-green-400"
                    aria-hidden="true"
                  />
                ) : (
                  <Circle className="size-3.5 text-foreground/25" aria-hidden="true" />
                )}
                {requirement.label}
              </li>
            );
          })}
        </ul>

        {error && (
          <p role="alert" className="text-sm text-red-700 dark:text-red-400">
            {error}
          </p>
        )}

        <button
          type="submit"
          disabled={!canSubmit}
          aria-busy={busy}
          className={`inline-flex w-full items-center justify-center gap-2 p-2.5 text-sm sm:w-auto ${primaryButton}`}
        >
          {busy && <LoaderCircle className="size-4 motion-safe:animate-spin" aria-hidden="true" />}
          {busy ? "Creating keys…" : "Create master password"}
        </button>
      </form>
    </DashboardCard>
  );
}
