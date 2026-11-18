// "Fliegenhirn fährt" – the brain process.
// UDP bridge to the BeamNG mod, live stream (SSE) to the dashboard, commands,
// memory files. Run:  node brain/server.js [--no-browser] [--port 8770]
import http from "node:http";
import dgram from "node:dgram";
import { Worker } from "node:worker_threads";
import { readFileSync, writeFileSync, existsSync, mkdirSync, readdirSync, statSync } from "node:fs";
import { join, extname, resolve, sep } from "node:path";
import { execFile } from "node:child_process";
import { pathToFileURL } from "node:url";
import { loadBrainData, ROOT, DATA_DIR } from "./brain-data.js";
import { Readout, MemoryError } from "./readout.js";
import { Episodes } from "./episode.js";
import { ControlLoop } from "./control-loop.js";
import { nextTimeScale } from "./timescale.js";

export const DEFAULTS = { httpPort: 8770, udpPort: 47100, beamngPort: 47101, disconnectMs: 500 };
const DASH_DIR = join(ROOT, "dashboard");
const MIME = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".json": "application/json; charset=utf-8", ".bin": "application/octet-stream", ".svg": "image/svg+xml" };
const DATA_FILES = new Set(["pos.bin", "group.bin", "meta.json", "roles.json"]);
const DAN_GROUP = { key: "dopamin", name: "Dopamin", color: "#ffd84a" };
const MEMORY_NAME = /^[\w\-äöüÄÖÜß]{1,60}$/;
const SSE_EVERY_MS = 100;

function featureKeys(roles) {
  const keys = [], seen = new Set();
  for (const d of roles.dn) { const k = `${d.type}|${d.side}`; if (!seen.has(k)) { seen.add(k); keys.push(k); } }
  return keys;
}

async function isOurApp(port) {
  return new Promise((res) => {
    const r = http.get({ host: "127.0.0.1", port, path: "/api/status", timeout: 1500 }, (resp) => {
      let d = ""; resp.on("data", (c) => (d += c));
      resp.on("end", () => { try { res(JSON.parse(d).app === "fliegenhirn"); } catch { res(false); } });
    });
    r.on("error", () => res(false)); r.on("timeout", () => { r.destroy(); res(false); });
  });
}

function listen(server, port) {
  return new Promise((res, rej) => {
    const onErr = (e) => { server.off("listening", onOk); rej(e); };
    const onOk = () => { server.off("error", onErr); res(); };
    server.once("error", onErr); server.once("listening", onOk);
    server.listen(port, "127.0.0.1");
  });
}

export async function startServer(opts = {}) {
  const o = { ...DEFAULTS, dataDir: DATA_DIR, memDir: join(ROOT, "memories"), portTries: 1, ...opts };
  const brain = o.brain || loadBrainData(o.dataDir);
  const { roles, meta } = brain;
  const n = meta.n;

  // --- groups incl. "Dopamin" for the DANs
  const groups = [...meta.groups, { id: meta.groups.length, ...DAN_GROUP }];
  const groupOf = Uint8Array.from(brain.group);
  for (const i of [...(roles.danReward || []), ...(roles.danPunish || [])]) groupOf[i] = groups.length - 1;
  const isDnLeft = new Uint8Array(n), isDnRight = new Uint8Array(n);
  for (const d of roles.dn) (d.side === "left" ? isDnLeft : isDnRight)[d.i] = 1;

  const keys = featureKeys(roles);
  const state = {
    driving: false, beamng: false, lastSensesAt: 0, prevSensesTime: null,
    learning: true, dopamine: true, block: "none", blockMask: new Uint8Array(n),
    speed: 1, timeScale: 1, spikesPerSec: 0, memoryName: "neu", trainedIn: [],
    danUntil: 0, danList: null, lastCtrl: null, lastSenses: null, lastReward: 0,
  };
  state.readout = new Readout(keys, { seed: (Math.random() * 2 ** 31) | 0 });
  state.episodes = new Episodes();

  // --- UDP
  const udp = dgram.createSocket("udp4");
  const send = (msg) => udp.send(JSON.stringify(msg), o.beamngPort, "127.0.0.1");
  const makeLoop = () => new ControlLoop({ roles, readout: state.readout, episodes: state.episodes, onReset: (end) => onEpisodeEnd(end) });
  state.loop = makeLoop();
  state.loop.dopamine = state.dopamine;

  // --- HTTP + SSE (bind first so a second start finds the running app)
  const clients = new Set();
  const server = http.createServer((req, res) => handle(req, res).catch((e) => { res.writeHead(500); res.end(String(e.message)); }));
  let port = o.httpPort, bound = false;
  for (let k = 0; k < o.portTries && !bound; k++, port++) {
    try { await listen(server, port); bound = true; break; }
    catch (e) {
      if (e.code !== "EADDRINUSE") throw e;
      if (await isOurApp(port)) return { alreadyRunning: port };
    }
  }
  if (!bound) throw new Error(`Kein freier Port (${o.httpPort}–${o.httpPort + o.portTries - 1})`);
  port = server.address().port;
  await new Promise((res, rej) => { udp.once("error", rej); udp.bind(o.udpPort, "127.0.0.1", () => { udp.off("error", rej); res(); }); });

  // --- worker
  const worker = new Worker(new URL("./brain-worker.js", import.meta.url));
  worker.postMessage(o.brain ? { type: "init", net: brain.net, seed: 1 } : { type: "init", dataDir: o.dataDir });
  let accSpikes = [], accSim = 0; // since last senses (for the readout)
  let sseSpikes = [], sseSim = 0, sseLast = Date.now(), statSpikes = 0, statSim = 0;
  worker.on("message", (m) => {
    if (m.type !== "frame") return;
    accSpikes.push(m.spikes); accSim += m.simMs;
    sseSpikes.push(m.spikes); sseSim += m.simMs;
    statSpikes += m.spikes.length; statSim += m.simMs;
    state.speed = m.speed;
    if (Date.now() - sseLast >= SSE_EVERY_MS) flushFrame();
  });

  function concat(list) {
    let len = 0; for (const a of list) len += a.length;
    const out = new Uint32Array(len); let off = 0;
    for (const a of list) { out.set(a, off); off += a.length; }
    return out;
  }

  function driveBrain(senses) {
    const d = senses ? state.loop.drive(senses) : { idx: new Uint32Array(0), rates: new Float32Array(0) };
    let idx = d.idx, rates = d.rates;
    if (state.danList && Date.now() < state.danUntil) {
      const extra = state.danList.list;
      const i2 = new Uint32Array(idx.length + extra.length), r2 = new Float32Array(idx.length + extra.length);
      i2.set(idx); r2.set(rates); i2.set(extra, idx.length); r2.fill(state.danList.hz, idx.length);
      idx = i2; rates = r2;
    }
    worker.postMessage({ type: "drive", idx, rates });
  }

  function onSenses(s) {
    const now = Date.now();
    state.lastSensesAt = now;
    if (!state.beamng) { state.beamng = true; broadcastStatus(); }
    state.lastSenses = s;
    driveBrain(s);
    const spikes = concat(accSpikes), simMs = accSim;
    accSpikes = []; accSim = 0;
    let dt = state.prevSensesTime == null || !Number.isFinite(s.time) ? 0.05 : s.time - state.prevSensesTime;
    if (!(dt > 0 && dt < 0.5)) dt = 0.05;
    state.prevSensesTime = s.time;
    if (!state.driving) { state.loop.features.addSpikes(spikes, simMs); return; }
    const out = state.loop.tick(s, spikes, simMs, dt);
    state.lastCtrl = out.ctrl; state.lastReward = out.reward;
    // make the two dopamine signals visible: PPL1 = side danger, PAM = reward
    if (state.dopamine) {
      if (Math.abs(out.side) > 0.1) { state.danList = { list: Uint32Array.from(roles.danPunish), hz: Math.min(200, 200 * Math.abs(out.side)) }; state.danUntil = now + 200; }
      else if (out.reward > 0.005) { state.danList = { list: Uint32Array.from(roles.danReward), hz: Math.min(200, 2000 * out.reward) }; state.danUntil = now + 200; }
    }
    state.lastSide = out.side;
    send({ t: "ctrl", seq: s.seq, ...out.ctrl });
  }

  function onEpisodeEnd() {
    send({ t: "reset" });
    state.prevSensesTime = null;
    broadcast("episode", { curve: state.episodes.curve.at(-1), event: state.episodes.events.at(-1), stats: state.episodes.stats() });
  }

  udp.on("message", (buf) => {
    let m; try { m = JSON.parse(buf); } catch { return; }
    if (m && m.t === "senses") onSenses(m);
  });

  let lastScaleAt = 0;
  const watchdog = setInterval(() => {
    if (state.beamng && Date.now() - state.lastSensesAt > o.disconnectMs) {
      state.beamng = false; state.prevSensesTime = null;
      driveBrain(null);
      broadcastStatus();
    }
    // slow motion: let BeamNG run as fast as the brain can follow
    if (state.driving && state.beamng && Date.now() - lastScaleAt > 1000) {
      const target = nextTimeScale(state.speed, state.timeScale);
      if (target !== state.timeScale) { state.timeScale = target; lastScaleAt = Date.now(); send({ t: "timeScale", value: target }); broadcastStatus(); }
    }
  }, 100);

  // --- SSE
  function sseWrite(res, ev, data) { res.write(`event: ${ev}\ndata: ${JSON.stringify(data)}\n\n`); }
  function broadcast(ev, data) { for (const c of clients) sseWrite(c, ev, data); }
  function statusObj() {
    return {
      app: "fliegenhirn", beamng: state.beamng, driving: state.driving, learning: state.readout.learning, dopamine: state.dopamine,
      block: state.block, speed: state.speed, timeScale: state.timeScale, spikesPerSec: state.spikesPerSec,
      memoryName: state.memoryName, trainedIn: state.trainedIn, stats: state.episodes.stats(),
    };
  }
  function broadcastStatus() { broadcast("status", statusObj()); }
  function helloObj() {
    return {
      n, groups, status: statusObj(), curve: state.episodes.curve, events: state.episodes.events,
      roles: { eyeL: roles.eyeL, eyeR: roles.eyeR, loomL: roles.loomL, loomR: roles.loomR, dn: roles.dn.map((d) => d.i), dan: [...(roles.danReward || []), ...(roles.danPunish || [])], eyeRule: roles.eyeRule },
      weights: topWeights(),
    };
  }
  function topWeights(k = 5) {
    const w = state.readout.wSteer;
    const idx = [...w.keys()].sort((a, b) => w[a] - w[b]);
    const pick = (list) => list.map((i) => ({ key: keys[i], w: +w[i].toFixed(3) }));
    return { left: pick(idx.slice(0, k)), right: pick(idx.slice(-k).reverse()) };
  }
  let statusTick = 0;
  function flushFrame() {
    const spikes = concat(sseSpikes), simMs = sseSim;
    sseSpikes = []; sseSim = 0; sseLast = Date.now();
    const counts = new Array(groups.length).fill(0);
    let dnL = 0, dnR = 0;
    for (let k = 0; k < spikes.length; k++) { const i = spikes[k]; counts[groupOf[i]]++; dnL += isDnLeft[i]; dnR += isDnRight[i]; }
    if (++statusTick % 10 === 0) {
      state.spikesPerSec = statSim > 0 ? Math.round((statSpikes * 1000) / statSim) : 0;
      statSpikes = 0; statSim = 0;
      broadcastStatus();
      if (statusTick % 30 === 0) broadcast("weights", topWeights());
    }
    if (!clients.size) return;
    // unique neurons that fired, for the brain map
    const seen = new Set(spikes);
    const uniq = Uint32Array.from(seen);
    broadcast("frame", {
      spikes: Buffer.from(uniq.buffer).toString("base64"), simMs, counts, dnL, dnR,
      ctrl: state.driving ? state.lastCtrl : null, senses: state.lastSenses, reward: state.lastReward,
      dopamine: state.readout.lastDopamine ?? 0, danger: state.lastSide ?? 0,
    });
  }
  const frameTimer = setInterval(() => { if (Date.now() - sseLast > 250) flushFrame(); }, 250);

  // --- commands
  function setBlock(key) {
    const mask = new Uint8Array(n);
    if (key === "all") mask.fill(1);
    else if (key !== "none") {
      const g = groups.find((x) => x.key === key);
      if (!g) return false;
      for (let i = 0; i < n; i++) if (groupOf[i] === g.id) mask[i] = 1;
    }
    state.block = key; state.blockMask = mask;
    worker.postMessage({ type: "block", mask });
    return true;
  }
  function memPath(name) {
    if (typeof name !== "string" || !MEMORY_NAME.test(name)) return null;
    const p = resolve(o.memDir, `${name}.json`);
    return p.startsWith(resolve(o.memDir) + sep) ? p : null;
  }
  function replaceFly(readout, episodes, name, trainedIn) {
    readout.learning = state.readout.learning;
    state.readout = readout; state.episodes = episodes; state.memoryName = name; state.trainedIn = trainedIn;
    state.loop = makeLoop(); state.loop.dopamine = state.dopamine;
    broadcast("hello", helloObj());
  }

  const commands = {
    start() { state.driving = true; state.prevSensesTime = null; state.episodes.abort(); if (!state.trainedIn.includes("beamng")) state.trainedIn = [...state.trainedIn, "beamng"]; },
    stop() { state.driving = false; state.timeScale = 1; send({ t: "timeScale", value: 1 }); send({ t: "release" }); },
    reset() { state.episodes.abort(); send({ t: "reset" }); },
    setStart() { send({ t: "setStart" }); },
    learning(v) { state.readout.learning = !!v; },
    dopamine(v) { state.dopamine = !!v; state.loop.dopamine = !!v; if (!v) state.danList = null; },
    block(key) { if (!setBlock(String(key))) throw Object.assign(new Error(`Unbekannte Gehirnregion: ${key}`), { status: 400 }); },
    newFly() { replaceFly(new Readout(keys, { seed: (Math.random() * 2 ** 31) | 0 }), new Episodes(), "neu", []); },
    loadMemory(name = "erfahren") {
      const p = memPath(name);
      if (!p || !existsSync(p)) throw Object.assign(new MemoryError(`Gedächtnis „${name}“ nicht gefunden`), { status: 400 });
      let m;
      try { m = JSON.parse(readFileSync(p, "utf8")); } catch { throw Object.assign(new MemoryError("Gedächtnis kann nicht geladen werden: Datei beschädigt"), { status: 400 }); }
      let ro;
      try { ro = Readout.fromMemory(m, keys, { seed: (Math.random() * 2 ** 31) | 0 }); } catch (e) { e.status = 400; throw e; }
      const ep = new Episodes(); ep.restore(m);
      replaceFly(ro, ep, name, Array.isArray(m.trainedIn) ? m.trainedIn : []);
    },
    saveMemory(name) {
      name = name || `fliege-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, "-")}`;
      const p = memPath(name);
      if (!p) throw Object.assign(new Error("Ungültiger Name"), { status: 400 });
      mkdirSync(o.memDir, { recursive: true });
      writeFileSync(p, JSON.stringify({ ...state.readout.toMemory(), ...state.episodes.toMemory(), created: new Date().toISOString(), trainedIn: state.trainedIn }));
      state.memoryName = name;
      return { saved: name };
    },
  };

  async function readBody(req) {
    let d = ""; for await (const c of req) { d += c; if (d.length > 1e5) break; }
    try { return JSON.parse(d || "{}"); } catch { return {}; }
  }
  function json(res, code, obj) {
    const b = JSON.stringify(obj);
    res.writeHead(code, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
    res.end(b);
  }

  // only this machine's own pages may talk to the brain (blocks other websites
  // and DNS rebinding): Host must be localhost, Origin (if sent) must be ours
  const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);
  function isLocal(hostHeader) {
    if (!hostHeader) return false;
    const m = /^(\[[^\]]+\]|[^:]+)(?::(\d+))?$/.exec(hostHeader);
    return !!m && LOCAL_HOSTS.has(m[1].toLowerCase()) && (!m[2] || Number(m[2]) === port);
  }

  async function handle(req, res) {
    if (!isLocal(req.headers.host)) { res.writeHead(403); return res.end("Nur lokal erreichbar"); }
    const origin = req.headers.origin;
    if (origin && origin !== "null") {
      let ok = false;
      try { ok = isLocal(new URL(origin).host); } catch {}
      if (!ok) { res.writeHead(403); return res.end("Fremde Webseite"); }
    }
    const url = new URL(req.url, "http://x");
    const path = decodeURIComponent(url.pathname);
    if (path === "/events") {
      res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-store", connection: "keep-alive" });
      res.write(": hi\n\n");
      sseWrite(res, "hello", helloObj());
      clients.add(res);
      req.on("close", () => clients.delete(res));
      return;
    }
    if (path === "/api/status") return json(res, 200, statusObj());
    if (path === "/api/memories") {
      const list = existsSync(o.memDir) ? readdirSync(o.memDir).filter((f) => f.endsWith(".json")).map((f) => f.slice(0, -5)) : [];
      return json(res, 200, list);
    }
    if (path === "/api/cmd" && req.method === "POST") {
      if (!String(req.headers["content-type"] || "").startsWith("application/json")) return json(res, 415, { error: "JSON erwartet" });
      const { cmd, arg } = await readBody(req);
      if (!Object.hasOwn(commands, cmd)) return json(res, 400, { error: `Unbekannter Befehl: ${cmd}` });
      try {
        const out = commands[cmd](arg) || {};
        broadcastStatus();
        return json(res, 200, { ok: true, ...out, status: statusObj() });
      } catch (e) { return json(res, e.status || 500, { error: e.message }); }
    }
    let file = null;
    if (path.startsWith("/data/")) {
      const name = path.slice(6);
      if (name === "group.bin") { res.writeHead(200, { "content-type": MIME[".bin"] }); return res.end(Buffer.from(groupOf.buffer)); }
      if (name === "meta.json") return json(res, 200, { ...meta, groups });
      if (DATA_FILES.has(name)) file = join(o.dataDir, name);
    } else {
      const rel = path === "/" ? "index.html" : path.slice(1);
      const p = resolve(DASH_DIR, rel);
      if (p.startsWith(resolve(DASH_DIR) + sep)) file = p;
    }
    if (!file || !existsSync(file) || !statSync(file).isFile()) { res.writeHead(404); return res.end("Nicht gefunden"); }
    res.writeHead(200, { "content-type": MIME[extname(file)] || "application/octet-stream", "cache-control": "no-store" });
    res.end(readFileSync(file));
  }

  async function close() {
    clearInterval(watchdog); clearInterval(frameTimer);
    for (const c of clients) c.end();
    await worker.terminate();
    udp.close();
    await new Promise((r) => server.close(r));
  }

  return { port, state, close, commands };
}

// --- CLI
if (import.meta.url === pathToFileURL(process.argv[1] || "").href) {
  const noBrowser = process.argv.includes("--no-browser");
  const pi = process.argv.indexOf("--port");
  startServer({ httpPort: pi > 0 ? Number(process.argv[pi + 1]) : DEFAULTS.httpPort, portTries: 11 }).then((r) => {
    const url = `http://localhost:${r.alreadyRunning || r.port}`;
    console.log(r.alreadyRunning ? `Fliegenhirn läuft schon: ${url}` : `Fliegenhirn fährt – läuft: ${url}`);
    if (!r.alreadyRunning) console.log("Dieses Fenster offen lassen. Zum Beenden schließen oder Strg+C drücken.");
    if (!noBrowser) process.platform === "win32" ? execFile("cmd", ["/c", "start", "", url]) : execFile("xdg-open", [url]);
    if (r.alreadyRunning) process.exit(0);
  }).catch((e) => { console.error(`Fehler: ${e.message}`); process.exit(1); });
}
