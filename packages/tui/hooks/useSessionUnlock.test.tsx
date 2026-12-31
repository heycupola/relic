/** @jsxImportSource @opentui/react */
import { afterEach, beforeEach, expect, mock, test } from "bun:test";
import { testRender } from "@opentui/react/test-utils";
import { act } from "react";
import { accountKeys, accountPrivateKey, device, PASSWORD, resetAccount } from "../testing/account";

const { useSessionUnlock } = await import("./useSessionUnlock");

let unlock: ReturnType<typeof useSessionUnlock>;
let current: Awaited<ReturnType<typeof testRender>> | null = null;

function Probe() {
  unlock = useSessionUnlock(accountKeys);
  return null;
}

async function start(action: () => void) {
  current = await testRender(<Probe />, { width: 40, height: 10 });
  await act(async () => unlock.requireUnlock(action));
}

beforeEach(resetAccount);
afterEach(() => {
  act(() => current?.renderer.destroy());
  current = null;
});

test("asks for the password once", async () => {
  device.password = PASSWORD;
  const action = mock(() => {});
  await start(action);
  expect(unlock.isPromptVisible).toBe(true);
  await act(async () => unlock.verify("wrong"));
  expect(unlock.error).toBe("Incorrect password");
  expect(action).not.toHaveBeenCalled();
  await act(async () => unlock.verify(PASSWORD));
  expect(action).toHaveBeenCalledTimes(1);
  await act(async () => unlock.requireUnlock(action));
  expect(action).toHaveBeenCalledTimes(2);
});

test("asks nothing on a device that has only the private key", async () => {
  device.privateKey = accountPrivateKey;
  const action = mock(() => {});
  await start(action);
  expect(action).toHaveBeenCalledTimes(1);
  expect(unlock.isPromptVisible).toBe(false);
});

test("takes the password of the account when the saved one is older", async () => {
  Object.assign(device, { privateKey: accountPrivateKey, password: "an older one" });
  const action = mock(() => {});
  await start(action);
  await act(async () => unlock.verify(PASSWORD));
  expect(action).toHaveBeenCalledTimes(1);
});
