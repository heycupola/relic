import { expect, test } from "bun:test";
import { WIDTH } from "./graphics";
import { refinedSweep } from "./locks";

test("the initial and reduced-motion frame shows the center of the sweep", () => {
  expect(refinedSweep(0)).toBe(WIDTH / 2);
  expect(refinedSweep(12)).toBe(refinedSweep(0));
});

test("the lock rests for three seconds before the next left-to-right pass", () => {
  expect(refinedSweep(4.49)).toBeGreaterThan(WIDTH - 1);
  expect(refinedSweep(4.5)).toBeNull();
  expect(refinedSweep(7.49)).toBeNull();
  expect(refinedSweep(7.5)).toBe(0);
  expect(refinedSweep(9.75)).toBe(WIDTH / 4);
});
