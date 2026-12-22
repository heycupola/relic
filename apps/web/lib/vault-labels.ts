import type { MessageKey } from "@/lib/i18n";
import type { VaultSecretScope, VaultSecretValueType } from "@/lib/vault-types";

export const SCOPE_LABELS: Record<VaultSecretScope, MessageKey> = {
  shared: "vault.shared",
  server: "vault.scopeServer",
  client: "vault.scopeClient",
};

export const VALUE_TYPE_LABELS: Record<VaultSecretValueType, MessageKey> = {
  string: "vault.typeString",
  number: "vault.typeNumber",
  boolean: "vault.typeBoolean",
};
