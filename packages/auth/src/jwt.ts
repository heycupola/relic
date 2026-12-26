import { SITE_URL } from "./constants";
import { AuthNetworkError, InvalidJwtError } from "./errors";
import { getJwtToken, getSessionToken, updateSessionJwt } from "./session";
import type { JwtTokenResponse } from "./types";

const JWT_EXPIRY_SECONDS = 15 * 60;
const REFRESH_COOLDOWN_MS = 5 * 1000;
const MAX_BACKOFF_MS = 30 * 1000;
const CIRCUIT_BREAKER_THRESHOLD = 3;
const CIRCUIT_BREAKER_RESET_MS = 60 * 1000;
const REQUEST_TIMEOUT_MS = 30 * 1000;

/** Where the session lives. Tests pass their own, so that they never touch the real one. */
export interface JwtSessionStore {
  getJwtToken: () => Promise<string | null>;
  getSessionToken: () => Promise<string | null>;
  updateSessionJwt: (jwtToken: string, jwtExpiresAt: number) => Promise<void>;
}

const sessionStore: JwtSessionStore = { getJwtToken, getSessionToken, updateSessionJwt };

interface RefreshState {
  lastFailureTime: number | null;
  consecutiveFailures: number;
  backoffMs: number;
  circuitOpen: boolean;
  circuitOpenTime: number | null;
  /** Set when the last failure was a network failure, so that a skipped refresh reports it too. */
  networkFailure: AuthNetworkError | null;
}

let refreshState: RefreshState = {
  lastFailureTime: null,
  consecutiveFailures: 0,
  backoffMs: 1000,
  circuitOpen: false,
  circuitOpenTime: null,
  networkFailure: null,
};

export interface Logger {
  debug: (message: string, ...args: unknown[]) => void;
  info: (message: string, ...args: unknown[]) => void;
  warn: (message: string, ...args: unknown[]) => void;
  error: (message: string, ...args: unknown[]) => void;
}

const noopLogger: Logger = {
  debug: () => undefined,
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
};

let logger: Logger = noopLogger;

export function setJwtLogger(customLogger: Logger): void {
  logger = customLogger;
}

function toNetworkError(error: unknown): AuthNetworkError {
  const timedOut = error instanceof Error && error.name === "TimeoutError";
  return new AuthNetworkError(
    timedOut
      ? `Couldn't reach Relic (request timed out after ${REQUEST_TIMEOUT_MS / 1000}s).`
      : "Couldn't reach Relic (network error).",
  );
}

/** Throws an `AuthNetworkError` when the server could not be reached or could not answer. */
export async function fetchJwtToken(sessionToken: string): Promise<string> {
  const tokenUrl = `${SITE_URL}/api/auth/convex/token`;

  let response: Response;
  let body: string;
  try {
    response = await fetch(tokenUrl, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${sessionToken}`,
      },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    // The connection can still drop, or the timeout fire, while the body arrives.
    body = await response.text();
  } catch (error) {
    throw toNetworkError(error);
  }

  // Only a 401 is about the session. Anything else comes from a proxy, a firewall or a bad deploy.
  if (response.status === 401) {
    throw new Error(`Failed to fetch JWT token: ${response.status} ${body}`);
  }
  if (!response.ok) {
    throw new AuthNetworkError(`Couldn't reach Relic (the server answered ${response.status}).`);
  }

  // A proxy or a captive portal answers 200 with a page of its own, which says nothing about
  // the session.
  let token: unknown;
  try {
    token = (JSON.parse(body) as Partial<JwtTokenResponse> | null)?.token;
  } catch {
    token = undefined;
  }
  if (typeof token !== "string" || token === "") {
    throw new AuthNetworkError("Couldn't reach Relic (the server's answer could not be read).");
  }
  return token;
}

function resetRefreshState(): void {
  refreshState = {
    lastFailureTime: null,
    consecutiveFailures: 0,
    backoffMs: 1000,
    circuitOpen: false,
    circuitOpenTime: null,
    networkFailure: null,
  };
}

function recordRefreshSuccess(): void {
  resetRefreshState();
}

function recordRefreshFailure(error: unknown): void {
  const now = Date.now();
  refreshState.networkFailure = error instanceof AuthNetworkError ? error : null;
  refreshState.lastFailureTime = now;
  refreshState.consecutiveFailures += 1;
  refreshState.backoffMs = Math.min(refreshState.backoffMs * 2, MAX_BACKOFF_MS);

  if (refreshState.consecutiveFailures >= CIRCUIT_BREAKER_THRESHOLD) {
    refreshState.circuitOpen = true;
    refreshState.circuitOpenTime = now;
    logger.warn(
      `JWT refresh circuit breaker opened after ${refreshState.consecutiveFailures} consecutive failures`,
    );
  }
}

function shouldAttemptRefresh(): boolean {
  const now = Date.now();

  if (refreshState.circuitOpen && refreshState.circuitOpenTime) {
    if (now - refreshState.circuitOpenTime >= CIRCUIT_BREAKER_RESET_MS) {
      logger.info("JWT refresh circuit breaker reset - attempting refresh");
      refreshState.circuitOpen = false;
      refreshState.circuitOpenTime = null;
      refreshState.consecutiveFailures = 0;
      refreshState.backoffMs = 1000;
      return true;
    }
    return false;
  }

  if (refreshState.lastFailureTime) {
    const timeSinceFailure = now - refreshState.lastFailureTime;
    if (timeSinceFailure < Math.max(REFRESH_COOLDOWN_MS, refreshState.backoffMs)) {
      return false;
    }
  }

  return true;
}

type RefreshResult = { token: string } | { token: null; networkFailure: AuthNetworkError | null };

async function resolveJwt(store: JwtSessionStore): Promise<RefreshResult> {
  const cachedJwt = await store.getJwtToken();
  if (cachedJwt) {
    if (refreshState.consecutiveFailures > 0) {
      resetRefreshState();
    }
    return { token: cachedJwt };
  }

  const sessionToken = await store.getSessionToken();
  if (!sessionToken) {
    return { token: null, networkFailure: null };
  }

  if (!shouldAttemptRefresh()) {
    logger.debug("JWT refresh skipped due to cooldown/backoff/circuit breaker");
    return { token: null, networkFailure: refreshState.networkFailure };
  }

  try {
    const jwtToken = await fetchJwtToken(sessionToken);
    const jwtExpiresAt = Date.now() + JWT_EXPIRY_SECONDS * 1000;
    await store.updateSessionJwt(jwtToken, jwtExpiresAt);
    recordRefreshSuccess();
    return { token: jwtToken };
  } catch (error) {
    logger.error("Failed to refresh JWT token:", error);
    recordRefreshFailure(error);
    return { token: null, networkFailure: refreshState.networkFailure };
  }
}

export async function getOrRefreshJwtToken(
  store: JwtSessionStore = sessionStore,
): Promise<string | null> {
  return (await resolveJwt(store)).token;
}

/**
 * Throws an `AuthNetworkError` when the session is here but could not be refreshed for a network
 * reason, and an `InvalidJwtError` when the user has to log in.
 */
export async function ensureValidJwt(store: JwtSessionStore = sessionStore): Promise<string> {
  const result = await resolveJwt(store);
  if (result.token) return result.token;
  // A new error each time, so that the stack shows this call.
  if ("networkFailure" in result && result.networkFailure) {
    throw new AuthNetworkError(result.networkFailure.message);
  }
  throw new InvalidJwtError("Not authenticated - no valid JWT token");
}
