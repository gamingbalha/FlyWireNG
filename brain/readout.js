// Our addition (not in the connectome): the learned link from the fly's
// descending neurons (DNs) to the car's steering wheel and pedals.
//
// Two dopamine-like teaching signals, like the two dopamine neuron groups of
// the fly (and like flies in "heat-box" experiments that learn to avoid the
// side where they get punished):
//   punish(side)  PPL1-like: "danger on the left/right" (a road edge is close).
//                 Steering learns which DN activity goes with which danger side
//                 and turns away from it (associative, three-factor:
//                 DN activity x steering output x dopamine).
//   reward(r)     PAM-like: progress along the road. Throttle learns by trying
//                 small variations ("Neugier") and keeping what was rewarded.

export const BIAS_STEER_MAX = 0.05;
export const BIAS_THROTTLE_MAX = 0.05; // too little to move the car on its own
export const SPEED_CAP_MS = 35 / 3.6;
export const BRAKE_DEADZONE = 0.2; // small negative pedal values coast, not brake
export const MEMORY_VERSION = 2;

export class MemoryError extends Error {}

const DEFAULTS = {
  lrSteer: 0.005,
  lrThrottle: 0.01,
  noiseSteer: 0.2, // steering exploration, smooth over noiseTauSec
  noiseTauSec: 0.5,
  noiseThrottle: 0.15,
  restless: 4, // pedal exploration x this while standing still (so it can't freeze for good)
  traceTauSec: 0.5,
  baselineTauSec: 0.1,
  statTauSec: 5, // running mean / spread of each DN feature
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
    this.mean = new Float32Array(n); // running mean rate per feature
    this.spread = new Float32Array(n).fill(1); // running mean |deviation|
    this.statsInit = false;
    this.learning = true;
    this.zc = new Float32Array(n); // centred, for steering
    this.zt = new Float32Array(n); // positive, for throttle
    this.zz = 0;
    this.eT = new Float32Array(n); this.ebT = 0;
    this.noiseT = 0; this.ouS = 0;
    this.baseline = 0; this.baselineInit = false;
    this.lastDopamine = 0; this.lastPunish = 0;
    this.active = false;
  }

  _gauss() {
    const u = 1 - this.rand(), v = this.rand();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
  }

  /** features: DN rates (Hz); explore adds trial variation; speedMs = car speed. */
  act(features, explore, speedMs) {
    const n = this.keys.length, o = this.o;
    if (!this.statsInit) { this.mean.set(features); this.statsInit = true; }
    let total = 0;
    for (let i = 0; i < n; i++) total += features[i];
    this.active = total > 1e-6; // no DN spikes at all = no command
    let ys = this.bSteer, yt = this.bThrottle, zz = 0;
    for (let i = 0; i < n; i++) {
      const f = features[i];
      const zc = this.active ? (f - this.mean[i]) / (this.spread[i] + 1) : 0;
      const zt = f / (this.mean[i] + this.spread[i] + 1);
      this.zc[i] = zc; this.zt[i] = zt;
      ys += this.wSteer[i] * zc;
      yt += this.wThrottle[i] * zt;
      zz += zc * zc;
    }
    this.zz = zz;
    // statistics follow the brain slowly (frozen when learning is off)
    if (this.learning && this.active) {
      const a = 0.05 / o.statTauSec;
      for (let i = 0; i < n; i++) {
        const f = features[i];
        this.mean[i] += a * (f - this.mean[i]);
        this.spread[i] += a * (Math.abs(f - this.mean[i]) - this.spread[i]);
      }
    }
    const meanS = Math.tanh(ys), meanT = clamp(yt, -1, 1);
    let nS = 0, nT = 0;
    if (explore) {
      const k = Math.exp(-0.05 / o.noiseTauSec);
      this.ouS = this.ouS * k + Math.sqrt(1 - k * k) * this._gauss();
      nS = this.ouS * o.noiseSteer;
      nT = this._gauss() * o.noiseThrottle * (speedMs < 0.5 ? o.restless : 1);
    }
    const steer = clamp(meanS + nS, -1, 1);
    const pedal = clamp(meanT + nT, -1, 1);
    this.noiseT = pedal - meanT; // the variation actually applied
    let throttle = Math.max(0, pedal);
    const brake = Math.max(0, -pedal - BRAKE_DEADZONE);
    if (speedMs >= SPEED_CAP_MS) throttle = 0;
    return { steer, throttle, brake };
  }

  /** PPL1-like punishment with a side: + = danger on the right, - = left. */
  punish(side, dtSec) {
    this.lastPunish = side;
    if (!this.learning || !side || !this.active) return;
    const k = (this.o.lrSteer * side * 10 * (dtSec / 0.05)) / (1 + this.zz);
    for (let i = 0; i < this.keys.length; i++) this.wSteer[i] -= k * this.zc[i];
    this.bSteer = clamp(this.bSteer - k * 0.1, -BIAS_STEER_MAX, BIAS_STEER_MAX);
  }

  /** PAM-like reward for progress: teaches the throttle. */
  reward(r, dtSec) {
    if (!this.baselineInit) { this.baseline = r; this.baselineInit = true; }
    const delta = r - this.baseline; // better or worse than expected
    this.baseline += Math.min(1, dtSec / this.o.baselineTauSec) * (r - this.baseline);
    this.lastDopamine = delta;
    if (!this.learning) return;
    const n = this.keys.length, o = this.o;
    const d = Math.exp(-dtSec / o.traceTauSec);
    let zz = 0;
    for (let i = 0; i < n; i++) { this.eT[i] = this.eT[i] * d + this.noiseT * this.zt[i]; zz += this.zt[i] * this.zt[i]; }
    this.ebT = this.ebT * d + this.noiseT;
    const k = (o.lrThrottle * delta) / (o.noiseThrottle ** 2 * (1 + zz));
    for (let i = 0; i < n; i++) this.wThrottle[i] += k * this.eT[i];
    this.bThrottle = clamp(this.bThrottle + k * this.ebT, -BIAS_THROTTLE_MAX, BIAS_THROTTLE_MAX);
  }

  toMemory(stats = {}) {
    return {
      version: MEMORY_VERSION,
      featureKeys: [...this.keys],
      wSteer: [...this.wSteer], bSteer: this.bSteer,
      wThrottle: [...this.wThrottle], bThrottle: this.bThrottle,
      mean: [...this.mean], spread: [...this.spread],
      ...stats,
    };
  }

  static fromMemory(m, keys, opts = {}) {
    const fail = (why) => { throw new MemoryError(`Gedächtnis kann nicht geladen werden: ${why}`); };
    if (!m || typeof m !== "object") fail("keine gültige Datei");
    if (m.version !== MEMORY_VERSION) fail(`unbekannte Version ${m.version}`);
    if (!Array.isArray(m.featureKeys) || m.featureKeys.length !== keys.length || m.featureKeys.some((k, i) => k !== keys[i]))
      fail("passt nicht zu diesem Gehirn (andere Nervenzellen)");
    for (const f of ["wSteer", "wThrottle", "mean", "spread"]) {
      if (!Array.isArray(m[f]) || m[f].length !== keys.length || m[f].some((x) => !Number.isFinite(x))) fail(`Feld ${f} beschädigt`);
    }
    for (const f of ["bSteer", "bThrottle"]) if (!Number.isFinite(m[f])) fail(`Feld ${f} beschädigt`);
    const ro = new Readout(keys, opts);
    ro.wSteer.set(m.wSteer); ro.wThrottle.set(m.wThrottle);
    ro.mean.set(m.mean); ro.spread.set(m.spread); ro.statsInit = true;
    ro.bSteer = clamp(m.bSteer, -BIAS_STEER_MAX, BIAS_STEER_MAX);
    ro.bThrottle = clamp(m.bThrottle, -BIAS_THROTTLE_MAX, BIAS_THROTTLE_MAX);
    return ro;
  }
}
