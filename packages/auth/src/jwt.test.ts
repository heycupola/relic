import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { AuthNetworkError, InvalidJwtError } from "./errors";
import { ensureValidJwt, getOrRefreshJwtToken, type JwtSessionStore } from "./jwt";

function store(session: { jwt?: string; token?: string | null } = {}) {
  const saved: string[] = [];
  const deps: JwtSessionStore = {
    getJwtToken: async () => session.jwt ?? null,
    getSessionToken: async () => (session.token === undefined ? "session-token" : session.token),
    updateSessionJwt: async (jwt) => {
      saved.push(jwt);
    },
  };
  return { deps, saved };
}

let fetchSpy: ReturnType<typeof spyOn<typeof globalThis, "fetch">>;

function answer(respond: () => Response): void {
  fetchSpy.mockImplementation((async () => respond()) as unknown as typeof fetch);
}

async function failure(deps: JwtSessionStore): Promise<Error> {
  try {
    await ensureValidJwt(deps);
  } catch (error) {
    return error as Error;
  }
  throw new Error("expected ensureValidJwt to fail");
}

beforeEach(async () => {
  // A cached token clears what an earlier test left in the module's refresh state.
  await ensureValidJwt(store({ jwt: "cached" }).deps);
  fetchSpy = spyOn(globalThis, "fetch");
});

afterEach(() => {
  fetchSpy.mockRestore();
});

describe("ensureValidJwt", () => {
  test("a fetch that throws is a network failure", async () => {
    answer(() => {
      throw new TypeError("connection refused");
    });
    const error = await failure(store().deps);
    expect(error).toBeInstanceOf(AuthNetworkError);
    expect(error).toBeInstanceOf(InvalidJwtError);
    expect(error.name).toBe("AuthNetworkError");
    expect(error.message).toBe("Couldn't reach Relic (network error).");
  });

  test("a timeout says so, and every request has one", async () => {
    answer(() => {
      throw new DOMException("The operation timed out.", "TimeoutError");
    });
    const error = await failure(store().deps);
    expect(error).toBeInstanceOf(AuthNetworkError);
    expect(error.message).toBe("Couldn't reach Relic (request timed out after 30s).");
    expect(fetchSpy.mock.calls[0]?.[1]?.signal).toBeInstanceOf(AbortSignal);
  });

  test("a connection that drops during the answer is a network failure", async () => {
    answer(
      () =>
        new Response(
          new ReadableStream({
            start: (controller) => controller.error(new Error("connection reset")),
          }),
        ),
    );
    expect(await failure(store().deps)).toBeInstanceOf(AuthNetworkError);
  });

  test.each([403, 404, 408, 429, 500, 503])("a %d answer is a network failure", async (status) => {
    answer(() => new Response("unavailable", { status }));
    const error = await failure(store().deps);
    expect(error).toBeInstanceOf(AuthNetworkError);
    expect(error.message).toBe(`Couldn't reach Relic (the server answered ${status}).`);
  });

  test.each(["<html>Sign in to this network</html>", "{}", "null", '{"token":""}'])(
    "an answer without a token is a network failure: %s",
    async (body) => {
      answer(() => new Response(body, { status: 200 }));
      const error = await failure(store().deps);
      expect(error).toBeInstanceOf(AuthNetworkError);
      expect(error.message).toBe("Couldn't reach Relic (the server's answer could not be read).");
    },
  );

  test("a 401 answer means not authenticated", async () => {
    answer(() => new Response("no", { status: 401 }));
    const error = await failure(store().deps);
    expect(error).toBeInstanceOf(InvalidJwtError);
    expect(error).not.toBeInstanceOf(AuthNetworkError);
    expect(error.message).toBe("Not authenticated - no valid JWT token");
  });

  test("a call inside the cooldown reports the failure that caused it", async () => {
    answer(() => new Response("", { status: 503 }));
    await failure(store().deps);
    const second = await failure(store().deps);
    expect(second).toBeInstanceOf(AuthNetworkError);
    expect(second.message).toBe("Couldn't reach Relic (the server answered 503).");
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  test("no session is never a network failure, even after one", async () => {
    answer(() => new Response("", { status: 503 }));
    await failure(store().deps);
    const error = await failure(store({ token: null }).deps);
    expect(error).toBeInstanceOf(InvalidJwtError);
    expect(error).not.toBeInstanceOf(AuthNetworkError);
  });

  test("a success after a failure resets the state", async () => {
    const start = Date.now();
    const now = spyOn(Date, "now").mockReturnValue(start);
    try {
      answer(() => new Response("", { status: 503 }));
      await failure(store().deps);

      now.mockReturnValue(start + 10_000);
      answer(() => Response.json({ token: "fresh" }));
      const { deps, saved } = store();
      expect(await ensureValidJwt(deps)).toBe("fresh");
      expect(saved).toEqual(["fresh"]);

      // No cooldown is left: the next refresh reaches the server and reports its own answer.
      answer(() => new Response("", { status: 401 }));
      expect(await failure(store().deps)).not.toBeInstanceOf(AuthNetworkError);
      expect(fetchSpy).toHaveBeenCalledTimes(3);
    } finally {
      now.mockRestore();
    }
  });
});

test("getOrRefreshJwtToken still returns null on failure", async () => {
  answer(() => new Response("", { status: 503 }));
  expect(await getOrRefreshJwtToken(store().deps)).toBeNull();
});
