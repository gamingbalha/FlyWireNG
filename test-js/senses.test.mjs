import { test } from "node:test";
import assert from "node:assert/strict";
import { sensesToDrive, DnFeatures, MAX_RATE, BASE_RATE } from "../brain/senses.js";

const roles = {
  eyeL: [0, 1], eyeR: [2, 3], loomL: [4], loomR: [5],
  dn: [
    { i: 10, type: "DNa02", side: "left" }, { i: 11, type: "DNa02", side: "left" },
    { i: 12, type: "DNa02", side: "right" }, { i: 13, type: "DNb05", side: "left" },
  ],
};
const base = { edgeL: 2, edgeR: 2, aheadAngle: 0, obstacle: 40, speed: 5, onRoad: true, crashed: false, progress: 0 };

function meanRate(drive, list) {
  let s = 0;
  for (const i of list) s += drive.rates[[...drive.idx].indexOf(i)];
  return s / list.length;
}

test("edge closer on left drives left eye harder, mirrored input mirrors rates", () => {
  const d = sensesToDrive({ ...base, edgeL: 0.5, edgeR: 3.5 }, roles);
  assert.ok(meanRate(d, roles.eyeL) > meanRate(d, roles.eyeR));
  const m = sensesToDrive({ ...base, edgeL: 3.5, edgeR: 0.5 }, roles);
  assert.equal(meanRate(m, roles.eyeR), meanRate(d, roles.eyeL));
  assert.equal(meanRate(m, roles.eyeL), meanRate(d, roles.eyeR));
});

test("road curving right: its outer (left) edge swings in front -> left eye", () => {
  const a = sensesToDrive(base, roles);
  const b = sensesToDrive({ ...base, aheadAngle: 0.3 }, roles);
  assert.ok(meanRate(b, roles.eyeL) > meanRate(a, roles.eyeL));
  assert.equal(meanRate(b, roles.eyeR), meanRate(a, roles.eyeR));
});

test("obstacle looming: near > far, nothing = 0", () => {
  const near = sensesToDrive({ ...base, obstacle: 5 }, roles);
  const far = sensesToDrive({ ...base, obstacle: 30 }, roles);
  const none = sensesToDrive({ ...base, obstacle: 40 }, roles);
  assert.ok(meanRate(near, roles.loomL) > meanRate(far, roles.loomL));
  assert.equal(meanRate(none, roles.loomL), 0);
  assert.equal(meanRate(none, roles.loomR), 0);
});

test("rates bounded, off-road side at maximum", () => {
  for (const s of [{ ...base, edgeL: -3, edgeR: 9, aheadAngle: 5, obstacle: -1 }, { ...base, edgeL: NaN, edgeR: 1e9 }]) {
    const d = sensesToDrive(s, roles);
    for (const r of d.rates) assert.ok(r >= 0 && r <= MAX_RATE, `rate ${r}`);
  }
  const off = sensesToDrive({ ...base, edgeL: 0 }, roles);
  assert.equal(meanRate(off, roles.eyeL), MAX_RATE);
});

test("features use simulated time, not batch size", () => {
  const a = new DnFeatures(roles), b = new DnFeatures(roles);
  // neuron 10 spikes at 20 Hz for 1 s
  for (let k = 0; k < 10; k++) a.addSpikes(Uint32Array.of(10, 10), 100);
  for (let k = 0; k < 100; k++) b.addSpikes(k % 5 === 0 ? Uint32Array.of(10) : new Uint32Array(0), 10);
  const va = a.vector(), vb = b.vector();
  const i = a.keys.indexOf("DNa02|left");
  assert.ok(Math.abs(va[i] - vb[i]) / va[i] < 0.2, `${va[i]} vs ${vb[i]}`);
});

test("features pool by type and side", () => {
  const f = new DnFeatures(roles, 150);
  // neurons 10 and 11 fire 50 Hz each, alternating: pool mean = 50 Hz (sum would be 100)
  for (let k = 0; k < 200; k++) f.addSpikes(Uint32Array.of(k % 2 === 0 ? 10 : 11), 10);
  const v = f.vector();
  assert.deepEqual(f.keys, ["DNa02|left", "DNa02|right", "DNb05|left"]);
  assert.ok(Math.abs(v[0] - 50) < 3, `pooled rate ${v[0]}`);
  assert.equal(v[1], 0);
});

test("at road centre both eyes still see the scene (background rate)", () => {
  const d = sensesToDrive({ ...base, edgeL: 4, edgeR: 4 }, roles);
  assert.ok(meanRate(d, roles.eyeL) >= BASE_RATE && BASE_RATE > 0);
  assert.equal(meanRate(d, roles.eyeL), meanRate(d, roles.eyeR));
});
