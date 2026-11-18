// Runs the brain simulation in its own thread, paced to (at most) real time.
// in:  init {net | dataDir, seed, params, slowMs?}, drive {idx, rates},
//      block {mask}, pause, resume
// out: frame {spikes: Uint32Array, simMs, wallMs, speed} every ~50 ms wall
import { parentPort } from "node:worker_threads";
import { Sim, DEFAULT_PARAMS } from "./sim-core.js";
import { loadBrainData } from "./brain-data.js";

const FRAME_MS = 50;
const WORK_MS = 40; // max continuous work per slice
const MAX_LAG_MS = 250; // fell further behind: don't try to catch up

let sim = null, running = true, slowMs = 0, dt = DEFAULT_PARAMS.dt;
let wallRef = 0, simRef = 0, simTotal = 0;
let pending = [], pendingSim = 0, lastPost = 0, speedAvg = 1;

function post() {
  const now = performance.now();
  let len = 0;
  for (const a of pending) len += a.length;
  const spikes = new Uint32Array(len);
  let o = 0;
  for (const a of pending) { spikes.set(a, o); o += a.length; }
  const wallMs = now - lastPost;
  if (wallMs > 0) speedAvg += 0.2 * (pendingSim / wallMs - speedAvg);
  parentPort.postMessage({ type: "frame", spikes, simMs: pendingSim, wallMs, speed: speedAvg }, [spikes.buffer]);
  pending = []; pendingSim = 0; lastPost = now;
}

function busy(ms) { const end = performance.now() + ms; while (performance.now() < end); }

function loop() {
  if (!sim || !running) return;
  const start = performance.now();
  let due = (start - wallRef) - (simTotal - simRef);
  if (due > MAX_LAG_MS) { wallRef = start - (simTotal - simRef) - MAX_LAG_MS; due = MAX_LAG_MS; }
  while (due >= dt && performance.now() - start < WORK_MS) {
    const k = Math.max(1, Math.min(20, Math.floor(due / dt)));
    const sp = sim.step(k);
    if (slowMs) busy(slowMs);
    if (sp.length) pending.push(sp);
    pendingSim += k * dt; simTotal += k * dt; due -= k * dt;
    if (performance.now() - lastPost >= FRAME_MS) post();
  }
  if (performance.now() - lastPost >= FRAME_MS) post();
  setTimeout(loop, due >= dt ? 0 : 2);
}

parentPort.on("message", (m) => {
  if (m.type === "init") {
    const params = { ...DEFAULT_PARAMS, ...(m.params || {}) };
    dt = params.dt;
    slowMs = m.slowMs || 0;
    const net = m.net || loadBrainData(m.dataDir).net;
    sim = new Sim(net, params, m.seed ?? ((Math.random() * 2 ** 31) | 0));
    wallRef = lastPost = performance.now(); simRef = simTotal = 0;
    parentPort.postMessage({ type: "ready", n: net.n });
    loop();
  } else if (!sim) {
    return;
  } else if (m.type === "drive") {
    sim.setDrive(m.idx, m.rates);
  } else if (m.type === "block") {
    sim.setBlocked(m.mask);
  } else if (m.type === "pause") {
    running = false;
  } else if (m.type === "resume" && !running) {
    running = true;
    wallRef = performance.now(); simRef = simTotal;
    loop();
  }
});
