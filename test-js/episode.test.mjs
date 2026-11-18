import { test } from "node:test";
import assert from "node:assert/strict";
import { Episodes, REWARD, dangerSide } from "../brain/episode.js";

const S = { edgeL: 2, edgeR: 2, aheadAngle: 0, obstacle: 40, speed: 5, onRoad: true, crashed: false, progress: 0.25 };

test("progress sums to reward and distance", () => {
  const e = new Episodes();
  let r = 0;
  for (let k = 0; k < 40; k++) r += e.update(S, 0.05).reward;
  assert.ok(Math.abs(r - 40 * 0.25 * REWARD.perMeter) < 1e-9);
  assert.ok(Math.abs(e.current.dist - 10) < 1e-9);
});

test("jump > 20 m is not rewarded", () => {
  const e = new Episodes();
  const { reward } = e.update({ ...S, progress: 150 }, 0.05);
  assert.equal(reward, 0);
  assert.equal(e.current.dist, 0);
});

test("leaving the road is punished once, then a little per step", () => {
  const e = new Episodes();
  e.update(S, 0.05);
  const first = e.update({ ...S, onRoad: false, progress: 0 }, 0.05).reward;
  const second = e.update({ ...S, onRoad: false, progress: 0 }, 0.05).reward;
  assert.equal(first, REWARD.leaveRoad + REWARD.offRoadPerSec * 0.05);
  assert.equal(second, REWARD.offRoadPerSec * 0.05);
});

test("off road for 2 s ends the run with 'offroad'", () => {
  const e = new Episodes();
  let ended = null, k = 0;
  while (!ended && k < 100) { ended = e.update({ ...S, onRoad: false, progress: 0 }, 0.05).ended; k++; }
  assert.equal(ended, "offroad");
  assert.ok(k >= 40 && k <= 41, `ended after ${k} steps`);
});

test("crash ends the run immediately", () => {
  const e = new Episodes();
  const u = e.update({ ...S, crashed: true, progress: 0 }, 0.05);
  assert.equal(u.ended, "crash");
  assert.ok(u.reward <= REWARD.crash);
});

test("standing still for 5 s ends the run with 'stuck'", () => {
  const e = new Episodes();
  let ended = null, k = 0;
  while (!ended && k < 200) { ended = e.update({ ...S, speed: 0.1, progress: 0 }, 0.05).ended; k++; }
  assert.equal(ended, "stuck");
  assert.ok(k >= 100 && k <= 101);
});

test("timeout after 120 s", () => {
  const e = new Episodes();
  let ended = null, k = 0;
  while (!ended && k < 3000) { ended = e.update(S, 0.05).ended; k++; }
  assert.equal(ended, "timeout");
});

test("stats, curve and German events", () => {
  const e = new Episodes();
  for (let k = 0; k < 20; k++) e.update(S, 0.05); // 5 m
  e.update({ ...S, crashed: true }, 0.05);
  for (let k = 0; k < 80; k++) e.update(S, 0.05); // 20 m
  e.update({ ...S, crashed: true }, 0.05);
  const st = e.stats();
  assert.equal(st.episodes, 2);
  assert.ok(Math.abs(st.best - 20.25) < 1e-6);
  assert.equal(e.curve.length, 2);
  assert.equal(e.curve[1].end, "crash");
  assert.match(e.events.at(-1).text, /Fahrt 2/);
  assert.match(e.events.at(-1).text, /Hindernis|gestoßen|Unfall/);
});

test("restore from memory continues counting", () => {
  const e = new Episodes();
  e.restore({ stats: { episodes: 7, practiceSec: 300, best: 88 }, curve: [{ ep: 7, dist: 88, sec: 30, end: "offroad" }], events: [] });
  e.update({ ...S, crashed: true }, 0.05);
  assert.equal(e.stats().episodes, 8);
  assert.equal(e.stats().best, 88);
});

test("getting stuck is punished; standing slow costs a little", () => {
  const e = new Episodes();
  const slow = e.update({ ...S, speed: 0.1, progress: 0 }, 0.05).reward;
  assert.ok(Math.abs(slow - REWARD.slowPerSec * 0.05) < 1e-9);
  let u;
  for (let k = 0; k < 200; k++) { u = e.update({ ...S, speed: 0.1, progress: 0 }, 0.05); if (u.ended) break; }
  assert.equal(u.ended, "stuck");
  assert.ok(u.reward <= REWARD.stuck);
});

test("danger side: + when the right edge is close, - when the left is, 0 in the middle", () => {
  assert.equal(dangerSide({ ...S, edgeL: 3, edgeR: 3 }), 0);
  assert.ok(dangerSide({ ...S, edgeL: 3.5, edgeR: 0.5 }) > 0.5);
  assert.ok(dangerSide({ ...S, edgeL: 0.5, edgeR: 3.5 }) < -0.5);
  assert.equal(dangerSide({ ...S, edgeL: -1, edgeR: 9 }), -1);
});

test("restore drops malformed curve and event entries", () => {
  const e = new Episodes();
  e.restore({ stats: { episodes: "x", best: null }, curve: [{ ep: 1, dist: 5, sec: 2, end: "crash" }, null, { dist: "viel" }, 7], events: [{ text: "ok", end: "crash" }, { text: 5 }, "kaputt"] });
  assert.equal(e.curve.length, 1);
  assert.equal(e.events.length, 1);
  assert.equal(e.stats().episodes, 0);
  assert.equal(e.stats().best, 0);
});
