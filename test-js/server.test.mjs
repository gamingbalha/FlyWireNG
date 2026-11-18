import { test } from "node:test";
import assert from "node:assert/strict";
import dgram from "node:dgram";
import http from "node:http";
import { mkdtempSync, writeFileSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startServer } from "../brain/server.js";
import { smallNet } from "./helpers.mjs";

// tiny brain: 0,1 eyes; 2,3 loom; 4,5 DNs; 6 DAN reward; 7 DAN punish
function tinyBrain() {
  const net = smallNet([[0, 4, 120], [1, 5, 120]], 8);
  const roles = { eyeL: [0], eyeR: [1], loomL: [2], loomR: [3], dn: [{ i: 4, type: "A", side: "left" }, { i: 5, type: "A", side: "right" }], danReward: [6], danPunish: [7] };
  const meta = { n: 8, groups: [{ id: 0, key: "sehen", name: "Sehen", color: "#7a5cff" }, { id: 1, key: "bewegung", name: "Bewegung", color: "#ffb534" }] };
  const group = Uint8Array.of(0, 0, 0, 0, 1, 1, 0, 0);
  return { net, roles, meta, group };
}

let portBase = 20000 + Math.floor(Math.random() * 20000);
async function boot(extra = {}) {
  const memDir = mkdtempSync(join(tmpdir(), "flymem-"));
  const p = portBase; portBase += 10;
  const srv = await startServer({ httpPort: p, udpPort: p + 1, beamngPort: p + 2, brain: tinyBrain(), memDir, disconnectMs: 300, ...extra });
  return { srv, memDir, http: srv.port, udp: p + 1, beamng: p + 2 };
}

const SENSES = { t: "senses", time: 0, edgeL: 2, edgeR: 2, aheadAngle: 0, obstacle: 40, speed: 3, onRoad: true, crashed: false, progress: 0.2, pos: [0, 0, 0] };

function fakeBeamng(ctx) {
  const sock = dgram.createSocket("udp4");
  const got = [];
  sock.on("message", (b) => got.push(JSON.parse(b)));
  return new Promise((res) => sock.bind(ctx.beamng, "127.0.0.1", () => {
    let seq = 0, timer = null;
    res({
      got,
      start() { timer = setInterval(() => sock.send(JSON.stringify({ ...SENSES, seq: ++seq, time: seq * 0.05 }), ctx.udp, "127.0.0.1"), 50); },
      stop() { clearInterval(timer); },
      close() { clearInterval(timer); sock.close(); },
    });
  }));
}

function req(port, method, path, body) {
  return new Promise((res, rej) => {
    const r = http.request({ host: "127.0.0.1", port, method, path, headers: { "content-type": "application/json" } }, (resp) => {
      let d = ""; resp.on("data", (c) => (d += c)); resp.on("end", () => res({ status: resp.statusCode, body: d }));
    });
    r.on("error", rej);
    if (body) r.write(JSON.stringify(body));
    r.end();
  });
}
const cmd = (ctx, c, arg) => req(ctx.http, "POST", "/api/cmd", { cmd: c, arg });
const status = async (ctx) => JSON.parse((await req(ctx.http, "GET", "/api/status")).body);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

function sse(port) {
  const events = [];
  const r = http.get({ host: "127.0.0.1", port, path: "/events" }, (resp) => {
    let buf = "";
    resp.on("data", (c) => {
      buf += c;
      let i;
      while ((i = buf.indexOf("\n\n")) >= 0) {
        const block = buf.slice(0, i); buf = buf.slice(i + 2);
        const ev = /event: (\w+)/.exec(block)?.[1], data = /data: (.*)/.exec(block)?.[1];
        if (ev) events.push({ ev, data: JSON.parse(data) });
      }
    });
  });
  return { events, close: () => r.destroy() };
}

test("fake BeamNG gets controls with matching seq while the fly drives", async () => {
  const ctx = await boot();
  const bng = await fakeBeamng(ctx);
  try {
    await cmd(ctx, "start");
    bng.start();
    await wait(600);
    const ctrls = bng.got.filter((m) => m.t === "ctrl");
    assert.ok(ctrls.length >= 5, `ctrl count ${ctrls.length}`);
    assert.ok(Number.isInteger(ctrls.at(-1).seq));
    for (const k of ["steer", "throttle", "brake"]) assert.ok(Number.isFinite(ctrls.at(-1)[k]));
    assert.equal((await status(ctx)).beamng, true);
  } finally { bng.close(); await ctx.srv.close(); }
});

test("no controls are sent while stopped", async () => {
  const ctx = await boot();
  const bng = await fakeBeamng(ctx);
  try {
    bng.start();
    await wait(400);
    assert.equal(bng.got.filter((m) => m.t === "ctrl").length, 0);
  } finally { bng.close(); await ctx.srv.close(); }
});

test("disconnect: no senses for the timeout -> beamng false and learning paused", async () => {
  const ctx = await boot();
  const bng = await fakeBeamng(ctx);
  try {
    await cmd(ctx, "start");
    bng.start();
    await wait(300);
    bng.stop();
    await wait(500);
    const st = await status(ctx);
    assert.equal(st.beamng, false);
    const w = [...ctx.srv.state.readout.wSteer];
    await wait(200);
    assert.deepEqual([...ctx.srv.state.readout.wSteer], w);
  } finally { bng.close(); await ctx.srv.close(); }
});

test("two SSE clients both stream; a late client gets hello with the curve", async () => {
  const ctx = await boot();
  const a = sse(ctx.http);
  try {
    await wait(300);
    ctx.srv.state.episodes.update({ ...SENSES, crashed: true }, 0.05);
    const b = sse(ctx.http);
    await wait(400);
    for (const c of [a, b]) {
      assert.ok(c.events.some((e) => e.ev === "hello"));
      assert.ok(c.events.some((e) => e.ev === "frame"), "no frames");
    }
    const hello = b.events.find((e) => e.ev === "hello").data;
    assert.equal(hello.curve.length, 1);
    b.close();
  } finally { a.close(); await ctx.srv.close(); }
});

test("save and load memory roundtrip; bad file -> 400 German message, fly unchanged", async () => {
  const ctx = await boot();
  try {
    ctx.srv.state.readout.wSteer[0] = 0.77;
    let r = await cmd(ctx, "saveMemory", "test-fliege");
    assert.equal(r.status, 200);
    assert.ok(readdirSync(ctx.memDir).includes("test-fliege.json"));
    await cmd(ctx, "newFly");
    assert.notEqual(ctx.srv.state.readout.wSteer[0], 0.77);
    r = await cmd(ctx, "loadMemory", "test-fliege");
    assert.equal(r.status, 200);
    assert.ok(Math.abs(ctx.srv.state.readout.wSteer[0] - 0.77) < 1e-6);
    writeFileSync(join(ctx.memDir, "kaputt.json"), "{nicht json");
    r = await cmd(ctx, "loadMemory", "kaputt");
    assert.equal(r.status, 400);
    assert.match(JSON.parse(r.body).error, /Gedächtnis/);
    assert.ok(Math.abs(ctx.srv.state.readout.wSteer[0] - 0.77) < 1e-6);
    r = await cmd(ctx, "loadMemory", "../../etc/passwd");
    assert.equal(r.status, 400);
  } finally { await ctx.srv.close(); }
});

test("second start detects the running app", async () => {
  const ctx = await boot();
  try {
    const again = await startServer({ httpPort: ctx.http, udpPort: ctx.udp, beamngPort: ctx.beamng, brain: tinyBrain(), memDir: ctx.memDir });
    assert.equal(again.alreadyRunning, ctx.http);
  } finally { await ctx.srv.close(); }
});

test("block group and dopamine switch", async () => {
  const ctx = await boot();
  const bng = await fakeBeamng(ctx);
  try {
    let r = await cmd(ctx, "block", "bewegung");
    assert.equal(r.status, 200);
    assert.deepEqual([...ctx.srv.state.blockMask], [0, 0, 0, 0, 1, 1, 0, 0]);
    r = await cmd(ctx, "block", "unbekannt");
    assert.equal(r.status, 400);
    await cmd(ctx, "block", "none");
    await cmd(ctx, "dopamine", false);
    await cmd(ctx, "start");
    bng.start();
    const w = [...ctx.srv.state.readout.wSteer];
    await wait(500);
    assert.deepEqual([...ctx.srv.state.readout.wSteer], w, "learned without dopamine");
    assert.equal((await status(ctx)).dopamine, false);
  } finally { bng.close(); await ctx.srv.close(); }
});

test("episode end sends reset to BeamNG", async () => {
  const ctx = await boot();
  const bng = await fakeBeamng(ctx);
  try {
    await cmd(ctx, "start");
    const sock = dgram.createSocket("udp4");
    await new Promise((r) => sock.bind(0, "127.0.0.1", r));
    sock.send(JSON.stringify({ ...SENSES, seq: 1, crashed: true }), ctx.udp, "127.0.0.1");
    await wait(300);
    sock.close();
    assert.ok(bng.got.some((m) => m.t === "reset"));
  } finally { bng.close(); await ctx.srv.close(); }
});

function rawReq(port, method, path, headers, body) {
  return new Promise((res, rej) => {
    const r = http.request({ host: "127.0.0.1", port, method, path, headers }, (resp) => { resp.resume(); resp.on("end", () => res(resp.statusCode)); });
    r.on("error", rej);
    if (body) r.write(body);
    r.end();
  });
}

test("commands from other websites or hosts are refused", async () => {
  const ctx = await boot();
  try {
    const body = JSON.stringify({ cmd: "newFly" });
    const json = { "content-type": "application/json" };
    assert.equal(await rawReq(ctx.http, "POST", "/api/cmd", { ...json, origin: "https://evil.example" }, body), 403);
    assert.equal(await rawReq(ctx.http, "POST", "/api/cmd", { ...json, host: "evil.example" }, body), 403);
    assert.equal(await rawReq(ctx.http, "GET", "/api/status", { host: "evil.example" }), 403);
    assert.equal(await rawReq(ctx.http, "POST", "/api/cmd", { "content-type": "text/plain" }, body), 415);
    assert.equal(await rawReq(ctx.http, "POST", "/api/cmd", { ...json, origin: `http://localhost:${ctx.http}` }, body), 200);
  } finally { await ctx.srv.close(); }
});

test("stop resets slow motion and tells BeamNG", async () => {
  const ctx = await boot();
  const bng = await fakeBeamng(ctx);
  try {
    ctx.srv.state.timeScale = 0.45;
    await cmd(ctx, "stop");
    await wait(150);
    assert.equal((await status(ctx)).timeScale, 1);
    assert.ok(bng.got.some((m) => m.t === "timeScale" && m.value === 1));
  } finally { bng.close(); await ctx.srv.close(); }
});
