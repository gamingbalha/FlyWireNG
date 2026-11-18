// Practice runs ("Fahrten"): reward per step, when a run ends, and what the
// fly "remembers" about its runs (statistics, learning curve, events).

export const REWARD = Object.freeze({
  perMeter: 0.1, // progress along the road
  offRoadPerSec: -0.4, // while off the road
  leaveRoad: -1, // once, when leaving the road
  crash: -2,
  stuck: -2, // once, when a run ends because the car stands still
  slowPerSec: -0.4, // while slower than END.stuckSpeed
});
export const DANGER_M = 2; // m: a road edge closer than this is "danger"

/** + = danger on the right (edge close), - = on the left, 0 = safe; in [-1, 1] */
export function dangerSide(s) {
  const d = (e) => (Number.isFinite(e) ? Math.min(1, Math.max(0, 1 - e / DANGER_M)) : 0);
  return d(s.edgeR) - d(s.edgeL);
}
export const END = Object.freeze({ offRoadSec: 2, stuckSec: 5, stuckSpeed: 0.5, maxSec: 120, maxJump: 20 });

const END_TEXT = {
  offroad: (m) => `nach ${m} m von der Straße abgekommen`,
  crash: (m) => `nach ${m} m gegen ein Hindernis gestoßen`,
  stuck: (m) => `nach ${m} m stehen geblieben`,
  timeout: (m) => `2 Minuten durchgefahren (${m} m)`,
};

export class Episodes {
  constructor() {
    this.curve = [];
    this.events = [];
    this.total = { episodes: 0, practiceSec: 0, best: 0 };
    this._newRun();
  }

  _newRun() {
    this.current = { dist: 0, sec: 0, offSec: 0, stillSec: 0, wasOnRoad: true };
  }

  /** one senses message; returns the reward for it and whether the run ended. */
  update(s, dtSec) {
    const c = this.current;
    c.sec += dtSec;
    this.total.practiceSec += dtSec;
    let reward = 0;
    const p = Number.isFinite(s.progress) && Math.abs(s.progress) <= END.maxJump ? s.progress : 0;
    c.dist += p;
    reward += REWARD.perMeter * p;
    if (!s.onRoad) {
      if (c.wasOnRoad) reward += REWARD.leaveRoad;
      reward += REWARD.offRoadPerSec * dtSec;
      c.offSec += dtSec;
    } else c.offSec = 0;
    c.wasOnRoad = !!s.onRoad;
    c.stillSec = s.speed < END.stuckSpeed ? c.stillSec + dtSec : 0;
    if (s.speed < END.stuckSpeed) reward += REWARD.slowPerSec * dtSec;

    let ended = null;
    if (s.crashed) { ended = "crash"; reward += REWARD.crash; }
    else if (c.offSec >= END.offRoadSec - 1e-9) ended = "offroad";
    else if (c.stillSec >= END.stuckSec - 1e-9) { ended = "stuck"; reward += REWARD.stuck; }
    else if (c.sec >= END.maxSec - 1e-9) ended = "timeout";
    if (ended) this._finish(ended);
    return { reward, ended };
  }

  _finish(end) {
    const c = this.current, t = this.total;
    t.episodes++;
    t.best = Math.max(t.best, c.dist);
    const dist = Math.round(c.dist * 100) / 100;
    this.curve.push({ ep: t.episodes, dist, sec: Math.round(c.sec * 10) / 10, end });
    this.events.push({ ep: t.episodes, end, text: `Fahrt ${t.episodes}: ${END_TEXT[end](Math.round(c.dist))}` });
    if (this.events.length > 50) this.events.shift();
    this._newRun();
  }

  /** start a fresh run without counting the current one (e.g. manual reset) */
  abort() { this._newRun(); }

  stats() { return { ...this.total }; }

  toMemory() { return { stats: this.stats(), curve: this.curve.slice(-500), events: this.events.slice(-20) }; }

  restore(m) {
    const st = m?.stats || {};
    const num = (x) => (Number.isFinite(+x) && x !== null ? +x : 0);
    this.total = { episodes: Math.max(0, num(st.episodes) | 0), practiceSec: num(st.practiceSec), best: num(st.best) };
    const okCurve = (c) => c && typeof c === "object" && Number.isFinite(c.dist) && typeof c.end === "string";
    const okEvent = (e) => e && typeof e === "object" && typeof e.text === "string";
    this.curve = Array.isArray(m?.curve) ? m.curve.filter(okCurve) : [];
    this.events = Array.isArray(m?.events) ? m.events.filter(okEvent) : [];
    this._newRun();
  }
}
