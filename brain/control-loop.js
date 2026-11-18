// One control step every 50 ms: senses -> eye input; DN spikes -> features ->
// readout -> controls; reward -> dopamine -> learning. No I/O here.
import { sensesToDrive, DnFeatures } from "./senses.js";
import { dangerSide } from "./episode.js";

export class ControlLoop {
  constructor({ roles, readout, episodes, onReset = () => {}, featureTauMs = 150 }) {
    this.roles = roles;
    this.readout = readout;
    this.episodes = episodes;
    this.onReset = onReset;
    this.features = new DnFeatures(roles, featureTauMs);
    this.dopamine = true; // experiment switch: reward reaches the readout
    this.lastReward = 0;
  }

  /** input rates for the brain from one senses message */
  drive(senses) { return sensesToDrive(senses, this.roles); }

  /** spikes emitted during the last simMs; returns the controls to send */
  tick(senses, spikes, simMs, dtSec) {
    this.features.addSpikes(spikes, simMs);
    const { reward, ended } = this.episodes.update(senses, dtSec);
    const side = dangerSide(senses);
    this.lastReward = reward; this.lastSide = side;
    if (this.dopamine) { this.readout.reward(reward, dtSec); this.readout.punish(side, dtSec); }
    const ctrl = this.readout.act(this.features.vector(), this.readout.learning, senses.speed);
    if (ended) this.onReset(ended);
    return { ctrl, reward, side, ended };
  }
}
