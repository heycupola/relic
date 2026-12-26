import { describe, expect, test } from "bun:test";
import { DOT_DONE, DOT_FRAMES, DOT_TICK, dotShape } from "./dots";

describe("dot frames", () => {
  test("every frame is three braille characters", () => {
    for (const frame of [...Object.values(DOT_FRAMES), ...Object.values(DOT_DONE)].flat()) {
      expect(frame).toMatch(/^[\u2800-\u28ff]{3}$/);
    }
  });

  test("the dots land as the tick", () => {
    for (const frames of Object.values(DOT_DONE)) expect(frames.at(-1)).toBe(DOT_TICK);
  });
});

describe("dotShape", () => {
  test.each([
    ["Preparing project key...", "lock"],
    ["Decrypting on this device...", "lock"],
    ["Encrypting and saving the new secret...", "lock"],
    ["Saving 4 secrets...", "lock"],
    ["Checking authentication...", "atom"],
    ["Connecting to Stripe...", "atom"],
    ["Waiting for authorization...", "atom"],
    ["Creating environment...", "bits"],
    ['Creating project "password server"...', "bits"],
    ["", "bits"],
  ] as const)("%s", (message, shape) => {
    expect(dotShape(message)).toBe(shape);
  });
});
