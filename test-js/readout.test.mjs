import { test } from "node:test";
import assert from "node:assert/strict";
import { Readout, MemoryError, BIAS_STEER_MAX, BIAS_THROTTLE_MAX, SPEED_CAP_MS } from "../brain/readout.js";

const KEYS = ["A|left", "A|right", "T|left"];

// "DN" features: A|left fires when danger is on the left (x < 0), A|right when
// on the right (x > 0); T fires tonically
function toy(x) { return Float32Array.of(Math.max(0, -x) * 20 + 2, Math.max(0, x) * 20 + 2, 10); }
function rng(seed) { let s = seed >>> 0; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); }

function trainSteer(ro, steps, seed = 1) {
  const r = rng(seed);
  for (let k = 0; k < steps; k++) {
    const x = r() * 2 - 1;
    ro.act(toy(x), true, 5);
    ro.punish(x, 0.05); // + = danger on the right
  }
}

test("side punishment teaches steering away from danger", () => {
  const ro = new Readout(KEYS, { seed: 3 });
  trainSteer(ro, 2000);
  assert.ok(ro.act(toy(0.8), false, 5).steer < -0.3, "danger right -> steer left");
  assert.ok(ro.act(toy(-0.8), false, 5).steer > 0.3, "danger left -> steer right");
});

test("progress reward teaches throttle", () => {
  const ro = new Readout(KEYS, { seed: 2 });
  const f = toy(0);
  for (let k = 0; k < 3000; k++) {
    const a = ro.act(f, true, 5);
    ro.reward(a.throttle - a.brake, 0.05); // more pedal = more progress
  }
  assert.ok(ro.act(f, false, 5).throttle > 0.3, `throttle ${ro.act(f, false, 5).throttle}`);
});

test("no learning when off", () => {
  const ro = new Readout(KEYS, { seed: 3 });
  ro.learning = false;
  const before = ro.toMemory();
  trainSteer(ro, 300);
  for (let k = 0; k < 300; k++) { ro.act(toy(0), true, 5); ro.reward(1, 0.05); }
  const after = ro.toMemory();
  for (const f of ["wSteer", "wThrottle", "bSteer", "bThrottle"]) assert.deepEqual(after[f], before[f], f);
});

test("no danger and constant reward = no drift", () => {
  const ro = new Readout(KEYS, { seed: 5 });
  const norm = () => Math.hypot(...ro.wSteer, ...ro.wThrottle);
  const n0 = norm(), r = rng(9);
  for (let k = 0; k < 2000; k++) { ro.act(toy(r() * 2 - 1), true, 5); ro.reward(0, 0.05); ro.punish(0, 0.05); }
  assert.ok(Math.abs(norm() - n0) < 0.05 * n0 + 1e-3, `${n0} -> ${norm()}`);
});

test("bias caps hold when only a bias would help", () => {
  const ro = new Readout(KEYS, { seed: 2 });
  for (let k = 0; k < 3000; k++) {
    const a = ro.act(new Float32Array(3), true, 5);
    ro.reward(a.throttle, 0.05); ro.punish(-1, 0.05);
  }
  assert.ok(Math.abs(ro.bSteer) <= BIAS_STEER_MAX + 1e-9);
  assert.ok(ro.bThrottle <= BIAS_THROTTLE_MAX + 1e-9);
});

test("brain off (no DN spikes) gives no drive", () => {
  const ro = new Readout(KEYS, { seed: 2 });
  trainSteer(ro, 1000);
  for (let k = 0; k < 1000; k++) { const a = ro.act(toy(0), true, 5); ro.reward(a.throttle, 0.05); }
  const a = ro.act(new Float32Array(3), false, 0);
  assert.ok(a.throttle <= BIAS_THROTTLE_MAX + 1e-9 && Math.abs(a.steer) <= BIAS_STEER_MAX + 1e-9, JSON.stringify(a));
});

test("memory roundtrip reproduces greedy actions", () => {
  const ro = new Readout(KEYS, { seed: 4 });
  trainSteer(ro, 500);
  const copy = Readout.fromMemory(JSON.parse(JSON.stringify(ro.toMemory({ episodes: 3 }))), KEYS);
  for (const x of [-1, -0.3, 0, 0.5, 1]) assert.deepEqual(copy.act(toy(x), false, 5), ro.act(toy(x), false, 5));
});

test("bad memory throws a German MemoryError", () => {
  const good = new Readout(KEYS, { seed: 1 }).toMemory({});
  const bad = [null, {}, { ...good, version: 99 }, { ...good, featureKeys: ["X|left", "A|right", "T|left"] }, { ...good, wSteer: [1] }, { ...good, mean: [1, "x", 2] }];
  for (const m of bad) {
    assert.throws(() => Readout.fromMemory(m, KEYS), (e) => e instanceof MemoryError && /Gedächtnis/.test(e.message));
  }
});

test("speed cap cuts throttle", () => {
  const ro = new Readout(KEYS, { seed: 1 });
  ro.bThrottle = BIAS_THROTTLE_MAX; ro.wThrottle.fill(1);
  assert.equal(ro.act(toy(0.5), false, SPEED_CAP_MS).throttle, 0);
  assert.ok(ro.act(toy(0.5), false, 1).throttle > 0);
});

test("small negative pedal values do not brake (dead zone)", () => {
  const ro = new Readout(KEYS, { seed: 1 });
  ro.bThrottle = -0.05; ro.wThrottle.fill(0);
  assert.equal(ro.act(toy(0), false, 5).brake, 0);
  ro.wThrottle.fill(-1);
  assert.ok(ro.act(toy(1), false, 5).brake > 0);
});

test("a fly standing still explores the pedal harder, so it can't freeze for good", () => {
  const ro = new Readout(KEYS, { seed: 7 });
  ro.wThrottle.fill(-0.15); // learned "don't press the pedal"
  const f = toy(0);
  let pressedStill = 0, pressedMoving = 0;
  for (let k = 0; k < 400; k++) {
    if (ro.act(f, true, 0).throttle > 0.1) pressedStill++;
    if (ro.act(f, true, 5).throttle > 0.1) pressedMoving++;
  }
  assert.ok(pressedStill > 60, `standing: pressed ${pressedStill}/400`);
  assert.ok(pressedStill > 2 * pressedMoving, `moving: ${pressedMoving}`);
});
