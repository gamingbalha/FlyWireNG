import { test } from "node:test";
import assert from "node:assert/strict";
import { Sim, DEFAULT_PARAMS } from "../brain/sim-core.js";
import { smallNet, randomNet, hasRealData, loadRealBrain } from "./helpers.mjs";

function firstSpikeStep(sim, steps, who) {
  for (let s = 0; s < steps; s++) {
    const sp = sim.step(1);
    if (sp.includes(who)) return s;
  }
  return -1;
}

test("single excitatory input fires target", () => {
  const sim = new Sim(smallNet([[0, 1, 40]], 2));
  sim.setDrive(Uint32Array.of(0), Float32Array.of(200));
  let first0 = -1, first1 = -1, count1 = 0;
  for (let s = 0; s < 200; s++) {
    const sp = sim.step(1);
    if (sp.includes(0) && first0 < 0) first0 = s;
    if (sp.includes(1)) { count1++; if (first1 < 0) first1 = s; }
  }
  assert.ok(count1 >= 1, "target never fired");
  assert.ok(first1 - first0 >= 4, `delay too short: ${first1 - first0}`);
});

test("inhibitory weight suppresses", () => {
  const sim = new Sim(smallNet([[0, 1, -40]], 2));
  sim.setDrive(Uint32Array.of(0), Float32Array.of(200));
  assert.equal(firstSpikeStep(sim, 200, 1), -1);
});

test("refractory limits rate", () => {
  const sim = new Sim(smallNet([], 1));
  sim.setDrive(Uint32Array.of(0), Float32Array.of(10000));
  const steps = 1000 / DEFAULT_PARAMS.dt;
  const spikes = sim.step(steps).length;
  assert.ok(spikes <= Math.floor(1000 / 2.2) + 1, `too many spikes: ${spikes}`);
  assert.ok(spikes > 100);
});

test("silent without input", () => {
  const sim = new Sim(randomNet(1000, 20), { ...DEFAULT_PARAMS, bgRate: 0, bgWeight: 0 });
  assert.equal(sim.step(2000).length, 0);
});

test("background gives low rate", () => {
  const sim = new Sim(smallNet([], 1000), { ...DEFAULT_PARAMS, bgRate: 5, bgWeight: 50 }); // unconnected: tests background alone
  const spikes = sim.step(2000).length; // 1 s
  const rate = spikes / 1000;
  assert.ok(rate > 0 && rate < 20, `mean rate ${rate}`);
});

test("drive can be cleared", () => {
  const sim = new Sim(smallNet([], 1));
  sim.setDrive(Uint32Array.of(0), Float32Array.of(200));
  assert.ok(sim.step(2000).length > 50);
  sim.setDrive(Uint32Array.of(0), Float32Array.of(0));
  assert.equal(sim.step(2000).length, 0);
});

const real = hasRealData() ? loadRealBrain() : null;
const joIdx = real ? Uint32Array.from([...real.meta.jo.A, ...real.meta.jo.B]) : null;

test("real brain saturation stays bounded", { skip: !real && "no app/data" }, () => {
  const sim = new Sim(real.net);
  sim.setDrive(joIdx, new Float32Array(joIdx.length).fill(150));
  const perSec = [];
  for (let s = 0; s < 10; s++) perSec.push(sim.step(2000).length / real.net.n);
  const last = perSec[9];
  const mid = perSec.slice(5, 9).reduce((a, b) => a + b) / 4;
  assert.ok(last < 30, `mean rate ${last} Hz`);
  assert.ok(last <= 1.2 * mid + 0.01, `still rising: ${perSec.map((x) => x.toFixed(2))}`);
});

test("real brain speed", { skip: !real && "no app/data" }, () => {
  const sim = new Sim(real.net);
  sim.setDrive(joIdx, new Float32Array(joIdx.length).fill(150));
  sim.step(200); // warm-up JIT
  const t0 = performance.now();
  sim.step(2000);
  const ms = performance.now() - t0;
  assert.ok(ms < 700, `1 simulated s took ${ms.toFixed(0)} ms`);
});

test("real brain calms down after sound stops", { skip: !real && "no app/data" }, () => {
  const sim = new Sim(real.net);
  sim.setDrive(joIdx, new Float32Array(joIdx.length).fill(150));
  sim.step(4000);
  sim.setDrive(joIdx, new Float32Array(joIdx.length));
  sim.step(1000); // 0.5 s to settle
  const after = sim.step(2000).length / real.net.n; // Hz per neuron
  assert.ok(after < 0.01, `still ${after.toFixed(3)} Hz per neuron after silence`);
});

test("rest shift brings neurons closer to threshold", () => {
  // one spike of weight 138 gives a ~6 mV bump: below the 7 mV gap at rest,
  // above the 5.5 mV gap with a 1.5 mV rest shift
  const fire = (restShift) => {
    const sim = new Sim(smallNet([[0, 1, 138]], 2), { ...DEFAULT_PARAMS, restShift });
    sim.setDrive(Uint32Array.of(0), Float32Array.of(20000)); // first step: neuron 0 fires
    sim.step(1);
    sim.setDrive(Uint32Array.of(0), Float32Array.of(0));
    return sim.step(200).includes(1);
  };
  assert.equal(fire(0), false);
  assert.equal(fire(1.5), true);
});

test("default rest shift is 0.5 mV", () => {
  assert.equal(DEFAULT_PARAMS.restShift, 0.5);
});

test("loud input for 20 s never tips the brain into runaway", { skip: !real && "no app/data" }, () => {
  // At restShift 1.5 this tipped by chance (memory circuits locked at ~0.5 Hz+).
  const LERN = real.meta.groups.find((g) => g.key === "lernen").id;
  let size = 0;
  for (const g of real.group) if (g === LERN) size++;
  for (const seed of [7, 11]) {
    const sim = new Sim(real.net, DEFAULT_PARAMS, seed);
    sim.setDrive(joIdx, new Float32Array(joIdx.length).fill(150));
    for (let s = 0; s < 20; s++) {
      let l = 0;
      for (const i of sim.step(2000)) if (real.group[i] === LERN) l++;
      assert.ok(l / size < 0.1, `seed ${seed}: memory circuits at ${(l / size).toFixed(2)} Hz after ${s} s`);
    }
  }
});

test("blocked neurons stay silent and stop propagation", () => {
  const sim = new Sim(smallNet([[0, 1, 120], [1, 2, 120]], 3));
  sim.setDrive(Uint32Array.of(0), Float32Array.of(500));
  sim.setBlocked(Uint8Array.of(0, 1, 0));
  const sp = sim.step(400); // 200 ms
  assert.ok(sp.includes(0), "driven neuron should still fire");
  assert.ok(!sp.includes(1) && !sp.includes(2), "blocked neuron or its target fired");
  sim.setBlocked(new Uint8Array(3));
  assert.ok(sim.step(200).includes(2), "unblocked chain should fire within 100 ms");
});

test("blocked driven neurons are not forced to spike", () => {
  const sim = new Sim(smallNet([], 1));
  sim.setDrive(Uint32Array.of(0), Float32Array.of(500));
  sim.setBlocked(Uint8Array.of(1));
  assert.equal(sim.step(400).length, 0);
});

// Spike-frequency adaptation ("fatigue"): our addition, not in Shiu et al.
function rateOfTarget(params) {
  const sim = new Sim(smallNet([[0, 1, 120]], 2), params, 1);
  sim.setDrive(Uint32Array.of(0), Float32Array.of(400));
  let c = 0;
  for (const i of sim.step(4000)) if (i === 1) c++; // 2 s
  return c / 2;
}

test("fatigue lowers sustained firing", () => {
  const fresh = rateOfTarget({ ...DEFAULT_PARAMS, aInc: 0 });
  const tired = rateOfTarget({ ...DEFAULT_PARAMS, aInc: 2, tauA: 200 });
  assert.ok(fresh > 20, `fresh ${fresh}`);
  assert.ok(tired < 0.7 * fresh, `fresh ${fresh} tired ${tired}`);
});

test("fatigue wears off: neurons return to rest and leave the active set", () => {
  const sim = new Sim(smallNet([[0, 1, 120]], 2), { ...DEFAULT_PARAMS, aInc: 2, tauA: 200 }, 1);
  sim.setDrive(Uint32Array.of(0), Float32Array.of(400));
  sim.step(2000);
  sim.setDrive(new Uint32Array(0), new Float32Array(0));
  sim.step(6000); // 3 s
  assert.equal(sim.activeLen, 0);
  assert.equal(sim.a[1], 0);
});

test("default params include fatigue", () => {
  assert.ok(DEFAULT_PARAMS.aInc > 0 && DEFAULT_PARAMS.tauA > 0);
});
