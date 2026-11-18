// Feasibility gate (plan Task 3): does left vs. right eye input reach the
// descending neurons differently, and does the brain calm down afterwards?
//   node brain/tools/feasibility.mjs [--soak-min 10] [--seeds 1,2,3] [--rate 150]
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { Sim, DEFAULT_PARAMS } from "../sim-core.js";

const DATA = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "data");
const arg = (k, d) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : d; };
const SOAK_MIN = Number(arg("--soak-min", "10"));
const SEEDS = arg("--seeds", "1,2,3").split(",").map(Number);
const EYE_RATE = Number(arg("--rate", "150"));
const COND_SEC = 3;
const STEPS_PER_SEC = 1000 / DEFAULT_PARAMS.dt;

function typed(name, Ctor) {
  const b = readFileSync(join(DATA, name));
  return new Ctor(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));
}
const meta = JSON.parse(readFileSync(join(DATA, "meta.json"), "utf8"));
const roles = JSON.parse(readFileSync(join(DATA, "roles.json"), "utf8"));
const net = { n: meta.n, indptr: typed("indptr.bin", Uint32Array), indices: typed("indices.bin", Uint32Array), weights: typed("weights.bin", Int16Array) };

const dnOf = new Int32Array(meta.n).fill(-1);
roles.dn.forEach((d, k) => (dnOf[d.i] = k));

function drive(sim, groups) {
  const idx = [], rates = [];
  for (const [list, hz] of groups) for (const i of list) { idx.push(i); rates.push(hz); }
  sim.setDrive(Uint32Array.from(idx), Float32Array.from(rates));
}

/** run `sec` simulated seconds; returns per-DN spike counts, total spikes, wall ms */
function run(sim, sec) {
  const counts = new Float64Array(roles.dn.length);
  let total = 0;
  const t0 = performance.now();
  const steps = Math.round(sec * STEPS_PER_SEC);
  for (let s = 0; s < steps; s += 20) {
    const sp = sim.step(Math.min(20, steps - s));
    total += sp.length;
    for (let k = 0; k < sp.length; k++) { const d = dnOf[sp[k]]; if (d >= 0) counts[d]++; }
  }
  return { counts, total, wallMs: performance.now() - t0 };
}

function byTypeSide(counts, sec) {
  const m = new Map();
  roles.dn.forEach((d, k) => {
    const key = d.type;
    if (!m.has(key)) m.set(key, { left: 0, right: 0, nl: 0, nr: 0 });
    const e = m.get(key);
    if (d.side === "left") { e.left += counts[k] / sec; e.nl++; } else if (d.side === "right") { e.right += counts[k] / sec; e.nr++; }
  });
  for (const e of m.values()) { e.left /= Math.max(1, e.nl); e.right /= Math.max(1, e.nr); }
  return m;
}

const sum = (a) => a.reduce((x, y) => x + y, 0);
const lines = [];
const log = (s) => { console.log(s); lines.push(s); };

log(`# Feasibility report (${new Date().toISOString()})`);
log(`eye rule: ${roles.eyeRule}, eyeL ${roles.eyeL.length}, eyeR ${roles.eyeR.length}, eye rate ${EYE_RATE} Hz, DNs ${roles.dn.length}`);
const results = { pass: true, reasons: [] };

for (const seed of SEEDS) {
  const sim = new Sim(net, DEFAULT_PARAMS, seed);
  log(`\n## seed ${seed}`);
  drive(sim, [[roles.eyeL, EYE_RATE]]);
  const a = run(sim, COND_SEC);
  drive(sim, []); run(sim, 1);
  drive(sim, [[roles.eyeR, EYE_RATE]]);
  const b = run(sim, COND_SEC);
  drive(sim, []); run(sim, 1);
  drive(sim, [[roles.loomL, 100], [roles.loomR, 100]]);
  const c = run(sim, COND_SEC);
  drive(sim, []);
  const after = run(sim, 2);
  const tail = run(sim, 1);

  const dnA = sum(a.counts) / COND_SEC, dnB = sum(b.counts) / COND_SEC, dnC = sum(c.counts) / COND_SEC;
  const ta = byTypeSide(a.counts, COND_SEC), tb = byTypeSide(b.counts, COND_SEC);
  let lat = 0; const latNames = [];
  for (const [type, ea] of ta) {
    const eb = tb.get(type);
    if (!ea.nl || !ea.nr) continue;
    const da = ea.left - ea.right, db = eb.left - eb.right;
    if (Math.abs(da) > 0.5 && Math.abs(db) > 0.5 && Math.sign(da) !== Math.sign(db)) { lat++; latNames.push(type); }
  }
  const drivenRate = Math.max(a.total, b.total) / COND_SEC;
  const realTime = (COND_SEC * 1000) / a.wallMs;
  log(`DN spikes/s: eyeL ${dnA.toFixed(0)}, eyeR ${dnB.toFixed(0)}, looming ${dnC.toFixed(0)}`);
  log(`active DNs (any spike): eyeL ${[...a.counts].filter((x) => x > 0).length}, eyeR ${[...b.counts].filter((x) => x > 0).length}`);
  log(`lateralised DN types: ${lat} ${latNames.slice(0, 20).join(", ")}`);
  log(`all spikes/s driven ${drivenRate.toFixed(0)}; 1 s tail after 2 s silence: ${tail.total} spikes`);
  log(`speed under eyeL: ${(realTime * 100).toFixed(0)} % of real time`);
  if (!(dnA > 0 && dnB > 0)) { results.pass = false; results.reasons.push(`seed ${seed}: no DN activity`); }
  if (lat < 10) { results.pass = false; results.reasons.push(`seed ${seed}: only ${lat} lateralised DN types`); }
  if (tail.total > 0.01 * drivenRate) { results.pass = false; results.reasons.push(`seed ${seed}: does not calm down (${tail.total}/s)`); }
  if (realTime < 1) results.reasons.push(`seed ${seed}: slower than real time (${(realTime * 100).toFixed(0)} %) – note, see plan`);
}

if (SOAK_MIN > 0) {
  log(`\n## soak: ${SOAK_MIN} min random eye/loom input + DAN pulses, then silence`);
  for (const seed of SEEDS) {
    const sim = new Sim(net, DEFAULT_PARAMS, seed);
    let rnd = seed * 9301 + 49297;
    const r = () => ((rnd = (rnd * 233280 + 49297) % 2147483647) / 2147483647);
    let simSec = 0, wall = 0, maxRate = 0;
    while (simSec < SOAK_MIN * 60) {
      const dur = 0.5 + 2.5 * r();
      const groups = [[roles.eyeL, 200 * r()], [roles.eyeR, 200 * r()], [roles.loomL, 200 * r() * r()], [roles.loomR, 200 * r() * r()]];
      if (r() < 0.3) groups.push([r() < 0.5 ? roles.danReward : roles.danPunish, 50]);
      drive(sim, groups);
      const x = run(sim, dur);
      simSec += dur; wall += x.wallMs; maxRate = Math.max(maxRate, x.total / dur);
    }
    drive(sim, []);
    run(sim, 1);
    const tail = run(sim, 1);
    log(`seed ${seed}: max ${maxRate.toFixed(0)} spikes/s, tail after silence ${tail.total}/s, compute ${(wall / 1000 / simSec).toFixed(2)} s per sim s`);
    if (tail.total > 0.01 * maxRate) { results.pass = false; results.reasons.push(`soak seed ${seed}: does not calm down`); }
  }
}

log(`\n**${results.pass ? "PASS" : "FAIL"}** ${results.reasons.join("; ")}`);
if (process.argv.includes("--write")) {
  const { writeFileSync } = await import("node:fs");
  writeFileSync(join(DATA, "..", "docs", "feasibility.md"), lines.join("\n") + "\n");
}
process.exitCode = results.pass ? 0 : 1;
