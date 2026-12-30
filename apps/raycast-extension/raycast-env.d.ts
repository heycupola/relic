/// <reference types="@raycast/api">

/* 🚧 🚧 🚧
 * This file is auto-generated from the extension's manifest.
 * Do not modify manually. Instead, update the `package.json` file.
 * 🚧 🚧 🚧 */

/* eslint-disable @typescript-eslint/ban-types */

type ExtensionPreferences = {
  /** Primary Action - What Return does on a secret in Search Secrets. */
  "primaryAction": "copy" | "paste",
  /** Relic CLI Path - The relic executable. Leave empty to look in the usual install locations. In the file picker, press ⌘⇧. to show hidden folders. */
  "cliPath"?: string
}

/** Preferences accessible in all the extension's commands */
declare type Preferences = ExtensionPreferences

declare namespace Preferences {
  /** Preferences accessible in the `search-secrets` command */
  export type SearchSecrets = ExtensionPreferences & {}
  /** Preferences accessible in the `save-secret` command */
  export type SaveSecret = ExtensionPreferences & {}
  /** Preferences accessible in the `search-vault` command */
  export type SearchVault = ExtensionPreferences & {}
  /** Preferences accessible in the `add-vault-item` command */
  export type AddVaultItem = ExtensionPreferences & {}
  /** Preferences accessible in the `allow-agent-command` command */
  export type AllowAgentCommand = ExtensionPreferences & {}
  /** Preferences accessible in the `show-agent-runs` command */
  export type ShowAgentRuns = ExtensionPreferences & {}
}

declare namespace Arguments {
  /** Arguments passed to the `search-secrets` command */
  export type SearchSecrets = {}
  /** Arguments passed to the `save-secret` command */
  export type SaveSecret = {}
  /** Arguments passed to the `search-vault` command */
  export type SearchVault = {}
  /** Arguments passed to the `add-vault-item` command */
  export type AddVaultItem = {}
  /** Arguments passed to the `allow-agent-command` command */
  export type AllowAgentCommand = {}
  /** Arguments passed to the `show-agent-runs` command */
  export type ShowAgentRuns = {}
}

