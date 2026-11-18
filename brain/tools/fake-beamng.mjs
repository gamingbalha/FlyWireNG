// Stand-in for BeamNG: the 2D track speaks the same UDP protocol as the mod.
//   node brain/tools/fake-beamng.mjs     (start the brain server first)
import dgram from "node:dgram";
import { Track2D } from "../track2d.js";

const BRAIN = 47100, OWN = 47101, DT = 0.05;
const track = new Track2D(1);
const sock = dgram.createSocket("udp4");
let ctrl = { steer: 0, throttle: 0, brake: 0 }, lastCtrl = 0, seq = 0, scale = 1;
sock.on("message", (b) => {
  let m; try { m = JSON.parse(b); } catch { return; }
  if (m.t === "ctrl") { ctrl = m; lastCtrl = Date.now(); }
  else if (m.t === "reset") track.reset();
  else if (m.t === "release") ctrl = { steer: 0, throttle: 0, brake: 0 };
  else if (m.t === "timeScale") { scale = m.value; console.log(`Zeitlupe ${scale}`); }
});
sock.bind(OWN, "127.0.0.1", () => {
  console.log("Test-BeamNG läuft (2D-Strecke) – sendet an Port", BRAIN);
  const tick = () => {
    const c = Date.now() - lastCtrl > 500 ? { steer: 0, throttle: 0, brake: 0.5 } : ctrl;
    const s = track.step(c, DT);
    sock.send(JSON.stringify({ ...s, seq: ++seq }), BRAIN, "127.0.0.1");
    setTimeout(tick, (DT * 1000) / scale);
  };
  tick();
});
