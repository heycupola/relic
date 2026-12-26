import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { createConnection, createServer, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DesktopSocketError, readResponseLine } from "./desktop-socket";

const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup();
});

describe("readResponseLine", () => {
  test("the end of the app's side is a closed connection, without waiting for a close", async () => {
    const dir = mkdtempSync(join(tmpdir(), "relic-socket-test-"));
    cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
    const path = join(dir, "s.sock");
    // The app stops sending and keeps the connection open, so no "close" follows.
    const accepted = new Set<Socket>();
    const server = createServer({ allowHalfOpen: true }, (socket) => {
      accepted.add(socket);
      socket.on("error", () => undefined);
      socket.end();
    });
    await new Promise<void>((resolve) => server.listen(path, resolve));
    const socket = createConnection({ path, allowHalfOpen: true });
    socket.on("error", () => undefined);
    cleanups.unshift(async () => {
      socket.destroy();
      for (const peer of accepted) peer.destroy();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    });
    await new Promise<void>((resolve) => socket.once("connect", resolve));

    let closed = false;
    socket.once("close", () => {
      closed = true;
    });
    const failure = await readResponseLine(socket, 4096, 2_000).catch((err: unknown) => err);
    expect(failure).toBeInstanceOf(DesktopSocketError);
    expect((failure as DesktopSocketError).reason).toBe("closed");
    expect(closed).toBe(false);
  });
});
