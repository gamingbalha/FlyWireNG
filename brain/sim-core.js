// Leaky integrate-and-fire network on the FlyWire wiring.
// Neuron model and constants follow Shiu et al. 2024 (Nature):
//   dv/dt = ((vRest - v) + g) / tauM,   dg/dt = -g / tauSyn
// A presynaptic spike adds weight * wSyn (mV) to g of the target after `delay`.
// Pure module: no DOM, runs in a Web Worker and in Node tests.

export const DEFAULT_PARAMS = Object.freeze({
  dt: 0.5, // ms
  vRest: -52, vReset: -52, vTh: -45, // mV
  tauM: 20, tauSyn: 5, tRef: 2.2, delay: 1.8, // ms
  wSyn: 0.275, // mV per synapse
  // Uniform resting depolarisation (mV): every neuron rests this much closer to
  // threshold, so sound-driven signals spread a little further. At 1.5 mV loud
  // input tipped the brain into runaway by chance; 0.5 keeps a safety margin
  // (see TUNING.md).
  restShift: 0.5,
  // Random background input per neuron (Hz, mV). Off: it drove the central
  // brain into saturation and kept every neuron busy (see TUNING.md).
  bgRate: 0, bgWeight: 0,
  // Spike-frequency adaptation ("fatigue") – OUR ADDITION, not in Shiu et al.
  // Each spike lowers the neuron's drive by aInc mV, recovering with tauA ms.
  // Without it, eye input only reaches the motor neurons by tipping the whole
  // brain into self-sustained activity (docs/feasibility.md).
  aInc: 2, tauA: 200,
});

const EPS = 1e-3; // mV; below this a neuron counts as at rest

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export class Sim {
  constructor(net, params = DEFAULT_PARAMS, seed = 1) {
    const p = { ...DEFAULT_PARAMS, ...params };
    p.vRest += p.restShift;
    p.vReset += p.restShift;
    this.p = p;
    this.n = net.n;
    this.indptr = net.indptr;
    this.indices = net.indices;
    // per-edge increment in mV, precomputed
    this.w = new Float32Array(net.weights.length);
    for (let j = 0; j < net.weights.length; j++) this.w[j] = net.weights[j] * p.wSyn;

    this.v = new Float32Array(this.n).fill(p.vRest);
    this.g = new Float32Array(this.n);
    this.a = new Float32Array(this.n); // adaptation (mV)
    this.decayA = Math.exp(-p.dt / p.tauA);
    this.refUntil = new Int32Array(this.n).fill(-1); // step index until which neuron is refractory
    this.isDriven = new Uint8Array(this.n);
    this.blocked = new Uint8Array(this.n); // 1 = switched off (experiment)
    this.driveIdx = new Uint32Array(0);
    this.driveProb = new Float32Array(0);

    this.decayG = Math.exp(-p.dt / p.tauSyn);
    this.kV = p.dt / p.tauM;
    this.refSteps = Math.round(p.tRef / p.dt);
    this.delaySteps = Math.max(1, Math.round(p.delay / p.dt));
    this.bgMean = this.n * p.bgRate * p.dt / 1000;

    // spikes waiting for delivery: ring of per-slot lists
    const slots = this.delaySteps + 1;
    this.ring = Array.from({ length: slots }, () => ({ buf: new Uint32Array(1024), len: 0 }));
    // active set: neurons with g != 0 or v != rest (others need no update)
    this.inActive = new Uint8Array(this.n);
    this.active = new Uint32Array(this.n);
    this.nextActive = new Uint32Array(this.n);
    this.activeLen = 0;
    this.spk = new Uint32Array(this.n);
    this.t = 0; // step counter
    this.out = new Uint32Array(4096);
    this.outLen = 0;
    this.rand = mulberry32(seed);
  }

  /** mask[i] = 1 switches neuron i off: it never spikes and is never driven. */
  setBlocked(mask) {
    this.blocked = mask.length === this.n ? Uint8Array.from(mask) : new Uint8Array(this.n);
  }

  setDrive(idx, ratesHz) {
    for (let k = 0; k < this.driveIdx.length; k++) this.isDriven[this.driveIdx[k]] = 0;
    this.driveIdx = Uint32Array.from(idx);
    this.driveProb = new Float32Array(idx.length);
    for (let k = 0; k < idx.length; k++) {
      this.driveProb[k] = Math.min(1, Math.max(0, ratesHz[k]) * this.p.dt / 1000);
      this.isDriven[idx[k]] = 1;
    }
  }

  _poisson(mean) {
    if (mean <= 0) return 0;
    if (mean > 30) {
      // normal approximation
      const u = 1 - this.rand(), v = this.rand();
      const z = Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
      return Math.max(0, Math.round(mean + Math.sqrt(mean) * z));
    }
    const L = Math.exp(-mean);
    let k = 0, prod = this.rand();
    while (prod > L) { k++; prod *= this.rand(); }
    return k;
  }

  _push(slot, i) {
    let s = this.ring[slot];
    if (s.len === s.buf.length) {
      const nb = new Uint32Array(s.buf.length * 2);
      nb.set(s.buf);
      s.buf = nb;
    }
    s.buf[s.len++] = i;
  }

  _emit(i, outLen) {
    if (outLen === this.out.length) {
      const nb = new Uint32Array(this.out.length * 2);
      nb.set(this.out);
      this.out = nb;
    }
    this.out[outLen] = i;
  }

  /** Advance k steps; returns the indices that spiked (with repeats). */
  step(k) {
    this.outLen = 0;
    for (let s = 0; s < k; s++) this._tick();
    return this.out.slice(0, this.outLen);
  }

  _tick() {
    const { n, v, g, a, refUntil, isDriven, blocked, indptr, indices, w, ring } = this;
    const decayA = this.decayA, aInc = this.p.aInc;
    const { vRest, vReset, vTh, bgWeight } = this.p;
    const decayG = this.decayG, kV = this.kV, refSteps = this.refSteps;
    const slots = ring.length;
    let outLen = this.outLen;
    const t = this.t;
    // 1. deliver spikes that were emitted delaySteps ago
    const inActive = this.inActive, active = this.active;
    let aLen = this.activeLen;
    const slot = ring[t % slots];
    for (let q = 0; q < slot.len; q++) {
      const pre = slot.buf[q];
      for (let j = indptr[pre], end = indptr[pre + 1]; j < end; j++) {
        const post = indices[j];
        g[post] += w[j];
        if (inActive[post] === 0) { inActive[post] = 1; active[aLen++] = post; }
      }
    }
    slot.len = 0;

    // 2. background input
    if (this.bgMean > 0) {
      const K = this._poisson(this.bgMean);
      for (let q = 0; q < K; q++) {
        const i = (this.rand() * n) | 0;
        g[i] += bgWeight;
        if (inActive[i] === 0) { inActive[i] = 1; active[aLen++] = i; }
      }
    }
    this.activeLen = aLen;

    const sendSlot = (t + this.delaySteps) % slots;

    // 3. forced (sensory) spikes
    const dIdx = this.driveIdx, dP = this.driveProb;
    for (let q = 0; q < dIdx.length; q++) {
      const i = dIdx[q];
      if (refUntil[i] >= t || blocked[i] === 1) continue;
      if (this.rand() < dP[q]) {
        v[i] = vReset;
        refUntil[i] = t + refSteps;
        this._push(sendSlot, i);
        this._emit(i, outLen++);
      }
    }

    // 4. integrate neurons that are away from rest (active set).
    // Hot loop: locals only, no method calls; spikes go to a scratch buffer.
    const act = this.active, nextAct = this.nextActive, spk = this.spk;
    const actLen = this.activeLen;
    let nextLen = 0, nSpk = 0;
    for (let q = 0; q < actLen; q++) {
      const i = act[q];
      const gi = g[i];
      let keep = 0;
      if (refUntil[i] >= t) {
        keep = 1;
      } else if (blocked[i] === 1) {
        v[i] = vRest;
      } else if (isDriven[i] === 0) {
        const vi = v[i];
        const nv = vi + kV * ((vRest - vi) + gi - a[i]);
        if (nv >= vTh) {
          v[i] = vReset;
          a[i] += aInc;
          refUntil[i] = t + refSteps;
          spk[nSpk++] = i;
          keep = 1;
        } else {
          const dv = nv - vRest;
          if (dv > EPS || dv < -EPS) { v[i] = nv; keep = 1; } else v[i] = vRest;
        }
      }
      const ai = a[i];
      if (ai !== 0) { const na = ai * decayA; if (na > EPS) { a[i] = na; keep = 1; } else a[i] = 0; }
      const ng = gi * decayG;
      if (ng > EPS || ng < -EPS) { g[i] = ng; keep = 1; } else g[i] = 0;
      if (keep === 1) nextAct[nextLen++] = i;
      else inActive[i] = 0;
    }
    for (let q = 0; q < nSpk; q++) {
      this._push(sendSlot, spk[q]);
      this._emit(spk[q], outLen++);
    }
    // keep the active list in memory order now and then: far fewer cache misses
    if ((t & 15) === 0 && nextLen > 1024) nextAct.subarray(0, nextLen).sort();
    this.active = nextAct; this.nextActive = act; this.activeLen = nextLen;
    this.t = t + 1;
    this.outLen = outLen;
  }
}
