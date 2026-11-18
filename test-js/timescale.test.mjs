import { test } from "node:test";
import assert from "node:assert/strict";
import { nextTimeScale } from "../brain/timescale.js";

test("slows the game when the brain falls behind", () => {
  assert.equal(nextTimeScale(0.5, 1), 0.45);
});

test("does not ratchet down while the brain keeps up at the slower speed", () => {
  // speed = brain time per wall time; at scale 0.45 a brain that manages 0.5 keeps up
  let s = 1;
  for (let k = 0; k < 50; k++) s = nextTimeScale(0.5, s);
  assert.equal(s, 0.45);
});

test("returns to real time when the brain recovers", () => {
  let s = 0.25;
  for (let k = 0; k < 5; k++) s = nextTimeScale(1.0, s);
  assert.equal(s, 1);
});

test("small wobbles do not change the scale (hysteresis)", () => {
  assert.equal(nextTimeScale(0.93, 1), 1);
  assert.equal(nextTimeScale(0.52, 0.45), 0.45);
});

test("never below 0.25", () => {
  assert.equal(nextTimeScale(0.05, 1), 0.25);
});
