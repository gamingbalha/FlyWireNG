import { test } from "node:test";
import assert from "node:assert/strict";
import { ControlLoop } from "../brain/control-loop.js";
import { Readout } from "../brain/readout.js";
import { Episodes } from "../brain/episode.js";

const roles = { eyeL: [0], eyeR: [1], loomL: [2], loomR: [3], dn: [{ i: 4, type: "A", side: "left" }, { i: 5, type: "A", side: "right" }] };
const S = { edgeL: 2, edgeR: 2, aheadAngle: 0, obstacle: 40, speed: 5, onRoad: true, crashed: false, progress: 0.25 };

function make(opts = {}) {
  const readout = new Readout(["A|left", "A|right"], { seed: 1 });
  return new ControlLoop({ roles, readout, episodes: new Episodes(), ...opts });
}

test("tick returns controls every call", () => {
  const loop = make();
  for (let k = 0; k < 10; k++) {
    const out = loop.tick(S, Uint32Array.of(4, 5), 50, 0.05);
    for (const key of ["steer", "throttle", "brake"]) assert.ok(Number.isFinite(out.ctrl[key]));
  }
});

test("drive maps senses to input neurons", () => {
  const d = make().drive({ ...S, edgeL: 0.5 });
  assert.deepEqual([...d.idx], [0, 1, 2, 3]);
  assert.ok(d.rates[0] > d.rates[1]);
});

test("episode end triggers reset callback", () => {
  let resets = 0;
  const loop = make({ onReset: () => resets++ });
  const out = loop.tick({ ...S, crashed: true }, new Uint32Array(0), 50, 0.05);
  assert.equal(out.ended, "crash");
  assert.equal(resets, 1);
});

test("dopamine off: readout does not learn but reward is still reported", () => {
  const loop = make();
  loop.dopamine = false;
  const w0 = [...loop.readout.wSteer];
  let r = 0;
  for (let k = 0; k < 100; k++) r += loop.tick({ ...S, progress: k % 2 ? 0.5 : 0 }, Uint32Array.of(k % 2 ? 4 : 5), 50, 0.05).reward;
  assert.deepEqual([...loop.readout.wSteer], w0);
  assert.ok(r > 0);
});

test("explore follows learning switch", () => {
  const loop = make();
  loop.readout.learning = false;
  const a = loop.tick(S, Uint32Array.of(4), 50, 0.05).ctrl;
  const b = loop.tick(S, Uint32Array.of(4), 50, 0.05).ctrl;
  assert.ok(Math.abs(a.steer - b.steer) < 0.05, "no random exploration when learning is off");
});

test("side danger reaches the readout as punishment", () => {
  const loop = make();
  let got = null;
  loop.readout.punish = (side) => { got = side; };
  loop.tick({ ...S, edgeL: 3.5, edgeR: 0.3 }, Uint32Array.of(4), 50, 0.05);
  assert.ok(got > 0);
  loop.dopamine = false; got = null;
  loop.tick({ ...S, edgeL: 3.5, edgeR: 0.3 }, Uint32Array.of(4), 50, 0.05);
  assert.equal(got, null);
});
