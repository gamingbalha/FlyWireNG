// Activity per functional group, and how it compares to the group's own
// resting level (measured during a silence calibration).

const BASELINE_FLOOR = 0.05; // Hz per neuron; avoids dividing by ~0 for silent groups

export class RegionMeter {
  constructor(groupSizes, tau = 0.5) {
    this.sizes = Float64Array.from(groupSizes, (s) => Math.max(1, s));
    this.tau = tau;
    const G = this.sizes.length;
    this.counts = new Float64Array(G);
    this.rate = new Float32Array(G);
    this.calSum = new Float64Array(G);
    this.calTime = 0;
    this.calibrating = false;
    this.baseline = null;
    this.rel = new Float32Array(G).fill(1);
  }

  add(spikeIdx, groupOf) {
    const c = this.counts;
    for (let k = 0; k < spikeIdx.length; k++) c[groupOf[spikeIdx[k]]]++;
  }

  /** dtSec: simulated time covered by the spikes added since the last tick. */
  tick(dtSec) {
    if (dtSec <= 0) return;
    const a = 1 - Math.exp(-dtSec / this.tau);
    for (let g = 0; g < this.rate.length; g++) {
      const inst = this.counts[g] / this.sizes[g] / dtSec;
      this.rate[g] += a * (inst - this.rate[g]);
      this.counts[g] = 0;
      if (this.calibrating) this.calSum[g] += inst * dtSec;
    }
    if (this.calibrating) this.calTime += dtSec;
  }

  startCalibration() {
    this.calibrating = true;
    this.calSum.fill(0);
    this.calTime = 0;
  }

  endCalibration() {
    this.calibrating = false;
    if (this.calTime > 0) this.baseline = Float32Array.from(this.calSum, (s) => s / this.calTime);
  }

  get isCalibrating() { return this.calibrating; }

  rates() { return this.rate; }

  relative() {
    if (!this.baseline) return this.rel.fill(1);
    for (let g = 0; g < this.rate.length; g++) this.rel[g] = this.rate[g] / Math.max(this.baseline[g], BASELINE_FLOOR);
    return this.rel;
  }
}

/** Value shown on a bar label. The resting brain is silent, so anything at or
 *  below rest is shown as ×1 ("wie in Ruhe") rather than ×0. */
export function displayRel(r) {
  return Math.max(1, r);
}
