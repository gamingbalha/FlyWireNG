// Our design (not biology): how the car's road senses become spike rates on
// the fly's visual input neurons, and how descending-neuron (DN) activity is
// summarised as features for the learned readout.

export const MAX_RATE = 100; // Hz, highest input rate (docs/feasibility.md)
// The eyes always see the scene: background rate on both sides, so the brain
// has ongoing activity even in the middle of the road.
export const BASE_RATE = 40; // Hz
export const EDGE_RANGE = 4; // m: an edge further away than this is not "seen"
export const AHEAD_RANGE = 0.5; // rad: road bending this much = full extra drive (outer edge's eye)
export const AHEAD_SHARE = 0.5; // extra drive for the bend, share of MAX_RATE
export const LOOM_NEAR = 5, LOOM_FAR = 40; // m

const clamp01 = (x) => (Number.isFinite(x) ? Math.min(1, Math.max(0, x)) : 0);

/** Eye and looming rates (Hz) for one senses message. */
export function senseRates(s) {
  const edge = (e) => (Number.isFinite(e) ? (MAX_RATE - BASE_RATE) * clamp01(1 - e / EDGE_RANGE) : 0);
  const bend = MAX_RATE * AHEAD_SHARE * clamp01(Math.abs(s.aheadAngle) / AHEAD_RANGE);
  // in a bend the OUTER road edge swings in front of the car: a right bend is
  // seen by the left eye, a left bend by the right eye
  const left = Math.min(MAX_RATE, BASE_RATE + edge(s.edgeL) + (s.aheadAngle > 0 ? bend : 0));
  const right = Math.min(MAX_RATE, BASE_RATE + edge(s.edgeR) + (s.aheadAngle < 0 ? bend : 0));
  const near = clamp01((LOOM_FAR - s.obstacle) / (LOOM_FAR - LOOM_NEAR));
  const loom = MAX_RATE * near * near;
  return { left, right, loom };
}

/** senses → {idx, rates} for Sim.setDrive. */
export function sensesToDrive(s, roles) {
  const r = senseRates(s);
  const groups = [[roles.eyeL, r.left], [roles.eyeR, r.right], [roles.loomL, r.loom], [roles.loomR, r.loom]];
  let n = 0;
  for (const [list] of groups) n += list.length;
  const idx = new Uint32Array(n), rates = new Float32Array(n);
  let o = 0;
  for (const [list, hz] of groups) for (const i of list) { idx[o] = i; rates[o++] = hz; }
  return { idx, rates };
}

/** Smoothed firing rate (Hz) of the descending neurons, pooled by type|side. */
export class DnFeatures {
  constructor(roles, tauMs = 150) {
    this.tauMs = tauMs;
    const keyIndex = new Map();
    this.keys = [];
    this.poolOf = new Map(); // neuron index -> pool
    for (const d of roles.dn) {
      const key = `${d.type}|${d.side}`;
      if (!keyIndex.has(key)) { keyIndex.set(key, this.keys.length); this.keys.push(key); }
      this.poolOf.set(d.i, keyIndex.get(key));
    }
    this.size = new Float32Array(this.keys.length);
    for (const p of this.poolOf.values()) this.size[p]++;
    this.rate = new Float32Array(this.keys.length);
    this.count = new Float32Array(this.keys.length);
  }

  /** spikes emitted during `simMs` of simulated time. */
  addSpikes(spikes, simMs) {
    if (simMs <= 0) return;
    this.count.fill(0);
    for (let k = 0; k < spikes.length; k++) {
      const p = this.poolOf.get(spikes[k]);
      if (p !== undefined) this.count[p]++;
    }
    const d = Math.exp(-simMs / this.tauMs);
    const perSec = 1000 / simMs;
    for (let p = 0; p < this.rate.length; p++) {
      this.rate[p] = this.rate[p] * d + (this.count[p] / this.size[p]) * perSec * (1 - d);
    }
  }

  vector() { return this.rate; }
}
