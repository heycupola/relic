import { expect, test } from "bun:test";
import { CONTENT_SIZE } from "./content";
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

test("content drawings use the same sweep timing on their square canvas", () => {
  expect(refinedSweep(0, CONTENT_SIZE)).toBe(CONTENT_SIZE / 2);
  expect(refinedSweep(4.5, CONTENT_SIZE)).toBeNull();
  expect(refinedSweep(7.5, CONTENT_SIZE)).toBe(0);
  expect(refinedSweep(9.75, CONTENT_SIZE)).toBe(CONTENT_SIZE / 4);
});
