import { test } from "node:test";
import assert from "node:assert/strict";
import { Readout, MemoryError, BIAS_STEER_MAX, BIAS_THROTTLE_MAX, SPEED_CAP_MS } from "../brain/readout.js";

const KEYS = ["A|left", "A|right"];

// two "DN" features encode a target x in [-1, 1] (left/right): like a brain whose
// left DNs fire when the road is to the left
function toy(x) { return Float32Array.of(Math.max(0, -x) * 20, Math.max(0, x) * 20); }

function rng(seed) { let s = seed >>> 0; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); }

function trainToy(ro, steps, seed = 1) {
  const r = rng(seed);
  let x = 0, errStart = 0, errEnd = 0;
  for (let k = 0; k < steps; k++) {
    if (k % 20 === 0) x = r() * 2 - 1;
    const f = toy(x);
    const a = ro.act(f, true, 5);
    ro.reward(-Math.abs(a.steer - x), 0.05);
    const greedy = Math.abs(ro.act(f, false, 5).steer - x);
    if (k < 300) errStart += greedy / 300;
    if (k >= steps - 300) errEnd += greedy / 300;
  }
  return { errStart, errEnd };
}

test("learns a toy steering task", () => {
  const ro = new Readout(KEYS, { seed: 3 });
  const { errStart, errEnd } = trainToy(ro, 3000);
  assert.ok(errEnd < 0.35 * errStart, `error ${errStart.toFixed(3)} -> ${errEnd.toFixed(3)}`);
});

test("no learning when off", () => {
  const ro = new Readout(KEYS, { seed: 3 });
  ro.learning = false;
  const before = JSON.stringify(ro.toMemory({}));
  trainToy(ro, 500);
  const after = ro.toMemory({});
  assert.deepEqual([after.wSteer, after.bSteer, after.wThrottle, after.bThrottle], (({ wSteer, bSteer, wThrottle, bThrottle }) => [wSteer, bSteer, wThrottle, bThrottle])(JSON.parse(before)));
});

test("constant reward = no drift", () => {
  const ro = new Readout(KEYS, { seed: 5 });
  const norm = () => Math.hypot(...ro.wSteer, ...ro.wThrottle);
  const n0 = norm();
  const r = rng(9);
  for (let k = 0; k < 2000; k++) { ro.act(toy(r() * 2 - 1), true, 5); ro.reward(0, 0.05); }
  assert.ok(Math.abs(norm() - n0) < 0.05 * n0 + 1e-3, `${n0} -> ${norm()}`);
});

test("bias caps hold when only a bias would help", () => {
  const ro = new Readout(KEYS, { seed: 2 });
  for (let k = 0; k < 3000; k++) {
    const a = ro.act(new Float32Array(2), true, 5);
    ro.reward(a.steer + a.throttle, 0.05); // rewards constant full steer + throttle
  }
  assert.ok(Math.abs(ro.bSteer) <= BIAS_STEER_MAX + 1e-9);
  assert.ok(ro.bThrottle <= BIAS_THROTTLE_MAX + 1e-9);
});

test("brain off gives (almost) no drive", () => {
  const ro = new Readout(KEYS, { seed: 2 });
  trainToy(ro, 1000);
  const a = ro.act(new Float32Array(2), false, 0);
  assert.ok(a.throttle <= BIAS_THROTTLE_MAX + 1e-9 && Math.abs(a.steer) <= BIAS_STEER_MAX + 1e-9, JSON.stringify(a));
});

test("memory roundtrip reproduces greedy actions", () => {
  const ro = new Readout(KEYS, { seed: 4 });
  trainToy(ro, 500);
  const copy = Readout.fromMemory(JSON.parse(JSON.stringify(ro.toMemory({ episodes: 3 }))), KEYS);
  for (const x of [-1, -0.3, 0, 0.5, 1]) assert.deepEqual(copy.act(toy(x), false, 5), ro.act(toy(x), false, 5));
});

test("bad memory throws a German MemoryError", () => {
  const good = new Readout(KEYS, { seed: 1 }).toMemory({});
  const bad = [null, {}, { ...good, version: 99 }, { ...good, featureKeys: ["X|left", "A|right"] }, { ...good, wSteer: [1] }, { ...good, wSteer: [1, "x"] }];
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
