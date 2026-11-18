// A tiny 2D training ground: a closed road (rounded rectangle, driven
// counter-clockwise) and a simple car. It produces exactly the same senses
// messages as the BeamNG mod, so learning can be proven and pre-trained
// without the game.

export const HALF_WIDTH = 4; // m, road is 8 m wide
const LEN_X = 200, LEN_Y = 120, RADIUS = 30, STEP = 0.5;
const AHEAD = 18, RAY_MAX = 40, RAY_ANGLES = [-0.35, 0, 0.35];
const WHEELBASE = 2.6, MAX_STEER = 0.5, SPEED_CAP = 35 / 3.6;
const ACCEL = 3, BRAKE = 8, DRAG = 0.15;

function buildCenterline() {
  // corners of the straight parts; corner arcs with RADIUS, CCW
  const hx = LEN_X / 2 - RADIUS, hy = LEN_Y / 2 - RADIUS;
  const segs = [];
  const line = (x0, y0, x1, y1) => segs.push({ kind: "line", x0, y0, x1, y1, len: Math.hypot(x1 - x0, y1 - y0) });
  const arc = (cx, cy, a0) => segs.push({ kind: "arc", cx, cy, a0, len: (Math.PI / 2) * RADIUS });
  line(-hx, -LEN_Y / 2, hx, -LEN_Y / 2); arc(hx, -hy, -Math.PI / 2);
  line(LEN_X / 2, -hy, LEN_X / 2, hy); arc(hx, hy, 0);
  line(hx, LEN_Y / 2, -hx, LEN_Y / 2); arc(-hx, hy, Math.PI / 2);
  line(-LEN_X / 2, hy, -LEN_X / 2, -hy); arc(-hx, -hy, Math.PI);
  const pts = [];
  for (const s of segs) {
    for (let d = 0; d < s.len; d += STEP) {
      if (s.kind === "line") { const f = d / s.len; pts.push([s.x0 + f * (s.x1 - s.x0), s.y0 + f * (s.y1 - s.y0)]); }
      else { const a = s.a0 + d / RADIUS; pts.push([s.cx + RADIUS * Math.cos(a), s.cy + RADIUS * Math.sin(a)]); }
    }
  }
  return pts;
}

const CENTER = buildCenterline();
const N = CENTER.length;
export const TRACK_LENGTH = N * STEP;
// a wall block just outside the first corner: driving straight on hits it
const WALL = { x0: LEN_X / 2 + 8, x1: LEN_X / 2 + 14, y0: -LEN_Y / 2 - 10, y1: -LEN_Y / 2 + 20 };

function rayBox(px, py, dx, dy, b) {
  let tmin = 0, tmax = RAY_MAX;
  for (const [p, d, lo, hi] of [[px, dx, b.x0, b.x1], [py, dy, b.y0, b.y1]]) {
    if (Math.abs(d) < 1e-9) { if (p < lo || p > hi) return RAY_MAX; continue; }
    let t1 = (lo - p) / d, t2 = (hi - p) / d;
    if (t1 > t2) [t1, t2] = [t2, t1];
    tmin = Math.max(tmin, t1); tmax = Math.min(tmax, t2);
    if (tmin > tmax) return RAY_MAX;
  }
  return tmin;
}

const wrapAngle = (a) => Math.atan2(Math.sin(a), Math.cos(a));

export class Track2D {
  constructor(seed = 1) { this.seed = seed; this.reset(); }

  reset() {
    // start on the first straight, a little after its beginning, facing +x
    this.k = 20;
    const [x, y] = CENTER[this.k];
    // small seed-dependent lateral offset so seeds differ
    this.x = x; this.y = y + ((this.seed * 37) % 7 - 3) * 0.2;
    this.h = 0; this.v = 0; this.time = 0;
  }

  _nearest() {
    let best = this.k, bd = Infinity;
    for (let o = -40; o <= 40; o++) {
      const j = (this.k + o + N) % N;
      const d = (CENTER[j][0] - this.x) ** 2 + (CENTER[j][1] - this.y) ** 2;
      if (d < bd) { bd = d; best = j; }
    }
    return best;
  }

  step(ctrl, dt) {
    const steer = Math.max(-1, Math.min(1, ctrl.steer || 0));
    const thr = Math.max(0, Math.min(1, ctrl.throttle || 0)), brk = Math.max(0, Math.min(1, ctrl.brake || 0));
    this.v = Math.max(0, Math.min(SPEED_CAP, this.v + (ACCEL * thr - BRAKE * brk - DRAG * this.v) * dt));
    // positive steer = turn right = heading decreases (x right, y up)
    this.h = wrapAngle(this.h - (this.v / WHEELBASE) * Math.tan(steer * MAX_STEER) * dt);
    const nx = this.x + this.v * Math.cos(this.h) * dt, ny = this.y + this.v * Math.sin(this.h) * dt;
    let crashed = false;
    if (nx > WALL.x0 && nx < WALL.x1 && ny > WALL.y0 && ny < WALL.y1) { crashed = true; this.v = 0; }
    else { this.x = nx; this.y = ny; }
    this.time += dt;

    const k0 = this.k;
    this.k = this._nearest();
    let dk = this.k - k0;
    if (dk > N / 2) dk -= N; else if (dk < -N / 2) dk += N;

    const [cx, cy] = CENTER[this.k], [nx2, ny2] = CENTER[(this.k + 1) % N];
    const tx = nx2 - cx, ty = ny2 - cy, tl = Math.hypot(tx, ty);
    // lateral offset, + = right of the driving direction
    const lat = ((this.x - cx) * ty - (this.y - cy) * tx) / tl;
    const onRoad = Math.abs(lat) <= HALF_WIDTH;
    const [ax, ay] = CENTER[(this.k + Math.round(AHEAD / STEP)) % N];
    const aheadAngle = -wrapAngle(Math.atan2(ay - this.y, ax - this.x) - this.h);
    let obstacle = RAY_MAX;
    for (const r of RAY_ANGLES) obstacle = Math.min(obstacle, rayBox(this.x, this.y, Math.cos(this.h + r), Math.sin(this.h + r), WALL));

    return {
      t: "senses", time: this.time,
      edgeL: HALF_WIDTH + lat, edgeR: HALF_WIDTH - lat,
      aheadAngle, obstacle, speed: this.v, onRoad, crashed,
      progress: onRoad ? dk * STEP : 0,
      pos: [this.x, this.y, 0],
    };
  }
}
