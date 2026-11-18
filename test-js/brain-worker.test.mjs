import { test } from "node:test";
import assert from "node:assert/strict";
import { Worker } from "node:worker_threads";
import { smallNet } from "./helpers.mjs";

const WORKER = new URL("../brain/brain-worker.js", import.meta.url);

function collect(worker, ms) {
  return new Promise((resolve) => {
    const frames = [];
    worker.on("message", (m) => { if (m.type === "frame") frames.push(m); });
    setTimeout(() => resolve(frames), ms);
  });
}

test("worker paces near real time and reports simMs", async () => {
  const w = new Worker(WORKER);
  w.postMessage({ type: "init", net: smallNet([[0, 1, 120]], 2), seed: 1 });
  w.postMessage({ type: "drive", idx: Uint32Array.of(0), rates: Float32Array.of(100) });
  const frames = await collect(w, 1000);
  await w.terminate();
  const sim = frames.reduce((s, f) => s + f.simMs, 0);
  assert.ok(sim > 850 && sim < 1100, `simMs ${sim}`);
  assert.ok(frames.length >= 12, `frames ${frames.length}`);
  assert.ok(frames.some((f) => f.spikes.length > 0));
});

test("falls behind gracefully: frames keep coming, simMs < wall", async () => {
  const w = new Worker(WORKER);
  w.postMessage({ type: "init", net: smallNet([[0, 1, 120]], 2), seed: 1, slowMs: 20 });
  const frames = await collect(w, 1000);
  await w.terminate();
  const sim = frames.reduce((s, f) => s + f.simMs, 0);
  assert.ok(frames.length >= 10, `frames ${frames.length}`);
  assert.ok(sim < 800, `simMs ${sim}`);
  assert.ok(frames.at(-1).speed < 0.8);
});

test("block silences neurons", async () => {
  const w = new Worker(WORKER);
  w.postMessage({ type: "init", net: smallNet([[0, 1, 120]], 2), seed: 1 });
  w.postMessage({ type: "drive", idx: Uint32Array.of(0), rates: Float32Array.of(200) });
  w.postMessage({ type: "block", mask: Uint8Array.of(1, 1) });
  const frames = await collect(w, 400);
  await w.terminate();
  assert.equal(frames.reduce((s, f) => s + f.spikes.length, 0), 0);
});
