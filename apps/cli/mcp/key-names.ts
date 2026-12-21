import { getApi, listSecretNamesViaApiKey, listSecretNamesViaServiceToken } from "../lib/api";
import { resolveOidcToken } from "../lib/oidc";
import type { CredentialSource } from "./approval";

export interface KeyNameOptions {
  environment: string;
  folder?: string;
  scope?: "client" | "server" | "shared";
}

function names(entries: ReadonlyArray<{ key: string }>): string[] {
  return [...new Set(entries.map((entry) => entry.key))].sort((a, b) => a.localeCompare(b));
}

/** Names are informative; never delay the approval prompt for a slow lookup. */
export const KEY_NAMES_TIMEOUT_MS = 2_000;

async function lookup(
  source: CredentialSource,
  projectId: string | null,
  options: KeyNameOptions,
  env: NodeJS.ProcessEnv,
): Promise<string[] | null> {
  if (source === "service-token") {
    const token = env.RELIC_SERVICE_TOKEN;
    if (!token) return null;
    const result = await listSecretNamesViaServiceToken(
      token,
      {
        environmentName: options.environment,
        folderName: options.folder,
        scope: options.scope,
      },
      await resolveOidcToken(),
    );
    return names(result.secrets);
  }
  if (!projectId) return null;
  if (source === "api-key") {
    const apiKey = env.RELIC_API_KEY;
    if (!apiKey) return null;
    const result = await listSecretNamesViaApiKey(apiKey, {
      projectId,
      environmentName: options.environment,
      folderName: options.folder,
      scope: options.scope,
    });
    return names(result.secrets);
  }
  const result = await getApi().listSecretNames({
    projectId,
    environmentName: options.environment,
    folderName: options.folder,
    scope: options.scope,
  });
  return names(result.secrets);
}

/**
 * Reads secret key names only (never values or ciphertext) so the approval prompt can show
 * what the command will receive. Failures and slow responses return null; names are optional.
 */
export async function listApprovalKeyNames(
  source: CredentialSource,
  projectId: string | null,
  options: KeyNameOptions,
  env: NodeJS.ProcessEnv = process.env,
): Promise<string[] | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      lookup(source, projectId, options, env),
      new Promise<null>((resolve) => {
        timer = setTimeout(() => resolve(null), KEY_NAMES_TIMEOUT_MS);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}
