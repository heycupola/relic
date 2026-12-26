import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { convexFetch, NetworkError } from "./api";

const URL = "https://convex.example.com/api/query";

let fetchSpy: ReturnType<typeof spyOn<typeof globalThis, "fetch">>;

function answer(respond: (init?: RequestInit) => Response | Promise<Response>): void {
  fetchSpy.mockImplementation((async (_url: unknown, init?: RequestInit) =>
    respond(init)) as unknown as typeof fetch);
}

async function failure(init?: RequestInit): Promise<Error> {
  try {
    await convexFetch(URL, init);
  } catch (error) {
    return error as Error;
  }
  throw new Error("expected convexFetch to fail");
}

beforeEach(() => {
  fetchSpy = spyOn(globalThis, "fetch");
});

afterEach(() => {
  fetchSpy.mockRestore();
});

describe("convexFetch", () => {
  test.each([200, 400, 560])("passes a %d answer through with its body", async (status) => {
    answer(
      () => new Response('{"ok":1}', { status, statusText: "Text", headers: { "x-test": "yes" } }),
    );
    const response = await convexFetch(URL);
    expect(response.status).toBe(status);
    expect(response.statusText).toBe("Text");
    expect(response.headers.get("x-test")).toBe("yes");
    expect(await response.text()).toBe('{"ok":1}');
  });

  test.each([204, 205, 304])("passes a %d answer through without a body", async (status) => {
    answer(() => new Response(null, { status }));
    const response = await convexFetch(URL);
    expect(response.status).toBe(status);
    expect(response.body).toBeNull();
  });

  test.each([429, 500, 503])(
    "a %d answer is a network failure without its body",
    async (status) => {
      answer(() => new Response("<html>proxy page</html>", { status }));
      const error = await failure();
      expect(error).toBeInstanceOf(NetworkError);
      expect(error.message).toBe(`Couldn't reach Relic (the server answered ${status}).`);
    },
  );

  test("a body that breaks is a network failure", async () => {
    answer(
      () =>
        new Response(
          new ReadableStream({ start: (controller) => controller.error(new Error("reset")) }),
        ),
    );
    const error = await failure();
    expect(error).toBeInstanceOf(NetworkError);
    expect(error.message).toBe("Couldn't reach Relic (network error).");
  });

  test("a body that stalls until the timeout says so", async () => {
    const timeout = new AbortController();
    const timeoutSpy = spyOn(AbortSignal, "timeout").mockReturnValue(timeout.signal);
    try {
      // Like a real body, this one ends with the reason of the signal that the request got.
      answer(
        (init) =>
          new Response(
            new ReadableStream({
              start: (controller) => {
                const signal = init!.signal!;
                signal.addEventListener("abort", () => controller.error(signal.reason));
                setTimeout(() =>
                  timeout.abort(new DOMException("The operation timed out.", "TimeoutError")),
                );
              },
            }),
          ),
      );
      const error = await failure();
      expect(error).toBeInstanceOf(NetworkError);
      expect(error.message).toBe("Couldn't reach Relic (request timed out after 30s).");
    } finally {
      timeoutSpy.mockRestore();
    }
  });

  test("the abort of a caller stays its own error, before and during the body", async () => {
    const early = new AbortController();
    early.abort(new Error("stopped by the caller"));
    answer((init) => {
      init!.signal!.throwIfAborted();
      return new Response("");
    });
    expect((await failure({ signal: early.signal })).message).toBe("stopped by the caller");

    const late = new AbortController();
    answer(
      (init) =>
        new Response(
          new ReadableStream({
            start: (controller) => {
              const signal = init!.signal!;
              signal.addEventListener("abort", () => controller.error(signal.reason));
              setTimeout(() => late.abort(new Error("stopped by the caller")));
            },
          }),
        ),
    );
    const error = await failure({ signal: late.signal });
    expect(error).not.toBeInstanceOf(NetworkError);
    expect(error.message).toBe("stopped by the caller");
  });
});
