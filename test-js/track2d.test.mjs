import { test } from "node:test";
import assert from "node:assert/strict";
import { Track2D, HALF_WIDTH } from "../brain/track2d.js";

test("straight throttle moves forward and stays on road for 3 s", () => {
  const t = new Track2D(1);
  let s, dist = 0;
  for (let k = 0; k < 60; k++) { s = t.step({ steer: 0, throttle: 0.5, brake: 0 }, 0.05); dist += s.progress; }
  assert.ok(s.onRoad, "left the road");
  assert.ok(dist > 5, `progress ${dist}`);
  assert.ok(s.speed > 1);
});

test("full steer leaves the road within 10 s", () => {
  const t = new Track2D(1);
  let off = false;
  for (let k = 0; k < 200 && !off; k++) off = !t.step({ steer: 1, throttle: 0.6, brake: 0 }, 0.05).onRoad;
  assert.ok(off);
});

test("steering right moves the car toward the right edge", () => {
  const t = new Track2D(1);
  let s = t.step({ steer: 0, throttle: 0.5, brake: 0 }, 0.05);
  const r0 = s.edgeR;
  for (let k = 0; k < 20; k++) s = t.step({ steer: 0.3, throttle: 0.5, brake: 0 }, 0.05);
  assert.ok(s.edgeR < r0, `edgeR ${r0} -> ${s.edgeR}`);
  assert.ok(Math.abs(s.edgeL + s.edgeR - 2 * HALF_WIDTH) < 1e-6);
});

test("senses within documented ranges", () => {
  const t = new Track2D(2);
  for (let k = 0; k < 400; k++) {
    const s = t.step({ steer: Math.sin(k / 15), throttle: 0.7, brake: 0 }, 0.05);
    assert.ok(s.obstacle >= 0 && s.obstacle <= 40);
    assert.ok(s.aheadAngle >= -Math.PI && s.aheadAngle <= Math.PI);
    assert.ok(s.speed >= 0 && s.speed <= 35 / 3.6 + 1e-6);
    assert.equal(typeof s.onRoad, "boolean");
  }
});

test("road ahead bends left on the counter-clockwise loop", () => {
  const t = new Track2D(1);
  // drive straight to near the first corner
  let s;
  for (let k = 0; k < 600; k++) {
    s = t.step({ steer: 0, throttle: 0.4, brake: 0 }, 0.05);
    if (s.aheadAngle < -0.1) break;
  }
  assert.ok(s.aheadAngle < -0.1, `aheadAngle ${s.aheadAngle}`);
});

test("deterministic per seed, reset returns to start", () => {
  const run = () => { const t = new Track2D(5); let s; for (let k = 0; k < 50; k++) s = t.step({ steer: 0.1, throttle: 0.5, brake: 0 }, 0.05); return s; };
  assert.deepEqual(run(), run());
  const t = new Track2D(5);
  const s0 = t.step({ steer: 0, throttle: 0, brake: 0 }, 0.05);
  for (let k = 0; k < 50; k++) t.step({ steer: 0.5, throttle: 1, brake: 0 }, 0.05);
  t.reset();
  assert.deepEqual(t.step({ steer: 0, throttle: 0, brake: 0 }, 0.05).pos, s0.pos);
});
