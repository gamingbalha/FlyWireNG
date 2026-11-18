// Learning proof (plan Task 6): the real brain practises on the 2D track as
// fast as the CPU allows, then a "brain off" check.
//   node brain/tools/train2d.mjs [--minutes 15] [--seed 1] [--memory file] [--out memories/train2d.json]
//                                [--lr 0.01] [--trace 0.5] [--noise 0.25]
import { writeFileSync, readFileSync, mkdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { Sim, DEFAULT_PARAMS } from "../sim-core.js";
import { Readout } from "../readout.js";
import { Episodes } from "../episode.js";
import { ControlLoop } from "../control-loop.js";
import { Track2D } from "../track2d.js";
import { loadBrainData, ROOT } from "../brain-data.js";

const arg = (k, d) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : d; };
const MINUTES = Number(arg("--minutes", "15"));
const SEED = Number(arg("--seed", "1"));
const OUT = arg("--out", join(ROOT, "memories", "train2d.json"));
const DT = 0.05;
const ropts = { seed: SEED, lr: Number(arg("--lr", "0.01")), traceTauSec: Number(arg("--trace", "0.5")), noiseSteer: Number(arg("--noise", "0.25")) };

const { roles, net } = loadBrainData();
const sim = new Sim(net, DEFAULT_PARAMS, SEED);
const keys = [];
{ const seen = new Set(); for (const d of roles.dn) { const k = `${d.type}|${d.side}`; if (!seen.has(k)) { seen.add(k); keys.push(k); } } }
let readout = new Readout(keys, ropts);
const episodes = new Episodes();
if (arg("--memory")) {
  const m = JSON.parse(readFileSync(arg("--memory"), "utf8"));
  readout = Readout.fromMemory(m, keys, ropts);
  episodes.restore(m);
}
const track = new Track2D(SEED);
const loop = new ControlLoop({ roles, readout, episodes, onReset: () => track.reset() });
const stepsPer = Math.round((DT * 1000) / DEFAULT_PARAMS.dt);

function runFor(simSec, { log = true, maxEpisodes = Infinity } = {}) {
  let ctrl = { steer: 0, throttle: 0, brake: 0 }, t = 0, n0 = episodes.curve.length;
  const t0 = performance.now();
  while (t < simSec && episodes.curve.length - n0 < maxEpisodes) {
    const s = track.step(ctrl, DT);
    const d = loop.drive(s);
    sim.setDrive(d.idx, d.rates);
    const spikes = sim.step(stepsPer);
    const out = loop.tick(s, spikes, DT * 1000, DT);
    ctrl = out.ctrl;
    t += DT;
    if (out.ended && log) {
      const c = episodes.curve.at(-1);
      console.log(`Fahrt ${String(c.ep).padStart(3)}  ${c.dist.toFixed(1).padStart(7)} m  ${c.sec.toFixed(1).padStart(5)} s  ${c.end.padEnd(8)}  |w| ${Math.hypot(...readout.wSteer).toFixed(2)}  ${(t / ((performance.now() - t0) / 1000)).toFixed(2)}x`);
    }
  }
  return episodes.curve.slice(n0);
}

console.log(`Training ${MINUTES} min simulated, seed ${SEED}, ${JSON.stringify(ropts)}`);
const curve = runFor(MINUTES * 60);
const mean = (a) => (a.length ? a.reduce((x, y) => x + y.dist, 0) / a.length : 0);
const first = mean(curve.slice(0, 10)), last = mean(curve.slice(-10));

mkdirSync(dirname(OUT), { recursive: true });
writeFileSync(OUT, JSON.stringify({ ...readout.toMemory(), ...episodes.toMemory(), created: new Date().toISOString(), trainedIn: ["2d"] }));

// greedy trained run, then brain-off check (all neurons blocked)
readout.learning = false;
track.reset(); episodes.abort();
const trained = mean(runFor(240, { log: false, maxEpisodes: 3 }));
sim.setBlocked(new Uint8Array(net.n).fill(1));
track.reset(); episodes.abort();
const off = mean(runFor(240, { log: false, maxEpisodes: 3 }));

const pass = curve.length >= 12 && last >= 3 * first && off < 0.25 * Math.max(trained, 1e-9);
console.log(`\nerste 10: ${first.toFixed(1)} m  letzte 10: ${last.toFixed(1)} m  ohne Neugier: ${trained.toFixed(1)} m  Gehirn aus: ${off.toFixed(1)} m`);
console.log(`${pass ? "PASS" : "FAIL"}  (gespeichert: ${OUT})`);
process.exitCode = pass ? 0 : 1;
