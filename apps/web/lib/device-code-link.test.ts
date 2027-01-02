import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  holdDeviceCode,
  readDeviceCode,
  takeDeviceCode,
  UNLOCK_DEVICE_PATH,
} from "./device-code-link";

const CODE = "7K2M-9XQ4-B3TN";
const realWindow = globalThis.window;

function openPage(hash: string, store = new Map<string, string>()) {
  const location = { pathname: UNLOCK_DEVICE_PATH, search: "", hash };
  const page = {
    location,
    history: {
      replaceState(_state: unknown, _title: string, url: string) {
        location.hash = new URL(url, "https://relic.invalid").hash;
      },
    },
    sessionStorage: {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => void store.set(key, value),
      removeItem: (key: string) => void store.delete(key),
    },
  };
  globalThis.window = page as never;
  return { location, store };
}

describe("the device code in the address", () => {
  const realNow = Date.now;
  beforeEach(() => void openPage(""));
  afterEach(() => {
    globalThis.window = realWindow;
    Date.now = realNow;
  });

  test("accepts only text that can be a code", () => {
    expect(readDeviceCode(`#${CODE}`)).toBe(CODE);
    expect(readDeviceCode("#7k2m9xq4b3tn")).toBe("7K2M9XQ4B3TN");
    for (const other of ["", "#", "#main", `#${CODE}-7K2M`, "#Call%20us", `#${CODE}\n`]) {
      expect(readDeviceCode(other)).toBeNull();
    }
  });

  test("leaves the address bar as soon as it is read", () => {
    const { location } = openPage(`#${CODE}`);
    expect(takeDeviceCode()).toBe(CODE);
    expect(location.hash).toBe("");
    expect(takeDeviceCode()).toBeNull();
  });

  test("survives the login once, and only as long as a request lives", () => {
    const { store } = openPage(`#${CODE}`);
    holdDeviceCode();
    openPage("", store);
    expect(takeDeviceCode()).toBe(CODE);
    expect(store.size).toBe(0);

    openPage(`#${CODE}`, store);
    holdDeviceCode();
    openPage("", store);
    Date.now = () => realNow() + 11 * 60_000;
    expect(takeDeviceCode()).toBeNull();
  });

  test("a new link wins over a code from before", () => {
    const { store } = openPage(`#${CODE}`);
    holdDeviceCode();
    openPage("#AAAA-BBBB-CCCC", store);
    expect(takeDeviceCode()).toBe("AAAA-BBBB-CCCC");
    expect(store.size).toBe(0);
  });
});
