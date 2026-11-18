// Our addition (not in the connectome): the learned link from the fly's
// descending neurons to the car's steering wheel and pedals.
//
// Learning is a three-factor rule (node perturbation): the fly tries small
// random variations of its actions ("Neugier"), an eligibility trace remembers
// which DN activity went with which variation, and a dopamine-like reward
// signal (reward minus expectation) decides whether that pairing is
// strengthened or weakened.

export const BIAS_STEER_MAX = 0.05;
export const BIAS_THROTTLE_MAX = 0.05; // too little to move the car on its own
export const SPEED_CAP_MS = 35 / 3.6;
export const BRAKE_DEADZONE = 0.2; // small negative pedal values coast, not brake
export const MEMORY_VERSION = 1;

export class MemoryError extends Error {}

const DEFAULTS = {
  lr: 0.01,
  noiseSteer: 0.25,
  noiseThrottle: 0.15,
  traceTauSec: 0.5,
  baselineTauSec: 0.1,
  scaleTauSec: 20,
  initStd: 0.01,
  seed: 1,
};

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

const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));

export class Readout {
  constructor(keys, opts = {}) {
    this.o = { ...DEFAULTS, ...opts };
    this.keys = [...keys];
    const n = keys.length;
    this.rand = mulberry32(this.o.seed);
    this.wSteer = new Float32Array(n);
    this.wThrottle = new Float32Array(n);
    for (let i = 0; i < n; i++) { this.wSteer[i] = this._gauss() * this.o.initStd; this.wThrottle[i] = this._gauss() * this.o.initStd; }
    this.bSteer = 0;
    this.bThrottle = 0;
    // feature scale: running mean of |rate| per feature; z = rate / (scale + 1)
    this.scale = new Float32Array(n);
    this.learning = true;
    this.z = new Float32Array(n);
    this.eS = new Float32Array(n); this.eT = new Float32Array(n);
    this.ebS = 0; this.ebT = 0;
    this.noiseS = 0; this.noiseT = 0;
    this.baseline = 0;
    this.baselineInit = false;
  }

  _gauss() {
    const u = 1 - this.rand(), v = this.rand();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
  }

  /** features: DN rates (Hz); explore adds trial noise; speedMs = car speed. */
  act(features, explore, speedMs) {
    const n = this.keys.length, z = this.z;
    if (!this.scaleInit) { this.scale.set(features); this.scaleInit = true; }
    let ys = this.bSteer, yt = this.bThrottle;
    for (let i = 0; i < n; i++) {
      z[i] = features[i] / (this.scale[i] + 1);
      ys += this.wSteer[i] * z[i];
      yt += this.wThrottle[i] * z[i];
    }
    const meanS = Math.tanh(ys), meanT = clamp(yt, -1, 1);
    const steer = clamp(meanS + (explore ? this._gauss() * this.o.noiseSteer : 0), -1, 1);
    const pedal = clamp(meanT + (explore ? this._gauss() * this.o.noiseThrottle : 0), -1, 1);
    // learn from the variation actually applied (clamping must not bias learning)
    this.noiseS = steer - meanS;
    this.noiseT = pedal - meanT;
    let throttle = Math.max(0, pedal);
    const brake = Math.max(0, -pedal - BRAKE_DEADZONE);
    if (speedMs >= SPEED_CAP_MS) throttle = 0;
    this._explored = explore;
    return { steer, throttle, brake };
  }

  /** dopamine-like signal: reward for the last action, dtSec since then. */
  reward(r, dtSec) {
    if (!this.learning) return;
    const n = this.keys.length, z = this.z, o = this.o;
    const d = Math.exp(-dtSec / o.traceTauSec);
    for (let i = 0; i < n; i++) {
      this.eS[i] = this.eS[i] * d + this.noiseS * z[i];
      this.eT[i] = this.eT[i] * d + this.noiseT * z[i];
    }
    this.ebS = this.ebS * d + this.noiseS;
    this.ebT = this.ebT * d + this.noiseT;
    if (!this.baselineInit) { this.baseline = r; this.baselineInit = true; }
    const delta = r - this.baseline; // "dopamine": better or worse than expected
    this.baseline += (dtSec / o.baselineTauSec) * (r - this.baseline);
    this.lastDopamine = delta;
    // normalised step (like NLMS): independent of how strongly the brain fires
    let zz = 0;
    for (let i = 0; i < n; i++) zz += z[i] * z[i];
    this.zzAvg = this.zzAvg === undefined ? zz : this.zzAvg + 0.01 * (zz - this.zzAvg);
    const kS = (o.lr * delta) / (o.noiseSteer ** 2 * (1 + this.zzAvg));
    const kT = (o.lr * delta) / (o.noiseThrottle ** 2 * (1 + this.zzAvg));
    for (let i = 0; i < n; i++) { this.wSteer[i] += kS * this.eS[i]; this.wThrottle[i] += kT * this.eT[i]; }
    this.bSteer = clamp(this.bSteer + kS * this.ebS, -BIAS_STEER_MAX, BIAS_STEER_MAX);
    this.bThrottle = clamp(this.bThrottle + kT * this.ebT, -BIAS_THROTTLE_MAX, BIAS_THROTTLE_MAX);
    // feature scale adapts slowly while learning (frozen when learning is off)
    const a = dtSec / o.scaleTauSec;
    for (let i = 0; i < n; i++) this.scale[i] += a * (z[i] * (this.scale[i] + 1) - this.scale[i]);
  }

  toMemory(stats = {}) {
    return {
      version: MEMORY_VERSION,
      featureKeys: [...this.keys],
      wSteer: [...this.wSteer], bSteer: this.bSteer,
      wThrottle: [...this.wThrottle], bThrottle: this.bThrottle,
      scale: [...this.scale],
      ...stats,
    };
  }

  static fromMemory(m, keys, opts = {}) {
    const fail = (why) => { throw new MemoryError(`Gedächtnis kann nicht geladen werden: ${why}`); };
    if (!m || typeof m !== "object") fail("keine gültige Datei");
    if (m.version !== MEMORY_VERSION) fail(`unbekannte Version ${m.version}`);
    if (!Array.isArray(m.featureKeys) || m.featureKeys.length !== keys.length || m.featureKeys.some((k, i) => k !== keys[i]))
      fail("passt nicht zu diesem Gehirn (andere Nervenzellen)");
    for (const f of ["wSteer", "wThrottle", "scale"]) {
      if (!Array.isArray(m[f]) || m[f].length !== keys.length || m[f].some((x) => !Number.isFinite(x))) fail(`Feld ${f} beschädigt`);
    }
    for (const f of ["bSteer", "bThrottle"]) if (!Number.isFinite(m[f])) fail(`Feld ${f} beschädigt`);
    const ro = new Readout(keys, opts);
    ro.wSteer.set(m.wSteer); ro.wThrottle.set(m.wThrottle); ro.scale.set(m.scale); ro.scaleInit = true;
    ro.bSteer = clamp(m.bSteer, -BIAS_STEER_MAX, BIAS_STEER_MAX);
    ro.bThrottle = clamp(m.bThrottle, -BIAS_THROTTLE_MAX, BIAS_THROTTLE_MAX);
    return ro;
  }
}
