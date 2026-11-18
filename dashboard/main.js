import { createRenderer } from "./render.js";
import { ThoughtPicker, CAPTION } from "./thoughts.js";
import { drawCurve } from "./charts.js";

const $ = (id) => document.getElementById(id);
const fmt = new Intl.NumberFormat("de-DE");
const fmt1 = new Intl.NumberFormat("de-DE", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const BAR_KEYS = ["sehen", "flucht", "bewegung", "lernen", "navigation", "dopamin"];
const BLOCK_CHOICES = [["none", "keine"], ["sehen", "Sehen"], ["flucht", "Flucht/Schreck"], ["lernen", "Lernen/Gedächtnis"], ["navigation", "Orientierung"], ["all", "Ganzes Gehirn"]];
const BAR_MIN = 0.01, BAR_MAX = 50; // Hz per neuron, log scale

let status = {}, curve = [], events = [], groups = [], sizes = [];
let lastFrame = null, rewardAvg = 0, lastEnded = null;
const thoughts = new ThoughtPicker();

async function cmd(c, arg) {
  const r = await fetch("/api/cmd", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ cmd: c, arg }) });
  const body = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(body.error || `Fehler ${r.status}`);
  if (body.status) applyStatus(body.status);
  return body;
}

function note(text, err = false) { const n = $("note"); n.textContent = text; n.classList.toggle("err", err); }

async function start() {
  let meta, pos, group;
  try {
    meta = await fetch("/data/meta.json").then((r) => r.json());
    pos = new Float32Array(await fetch("/data/pos.bin").then((r) => r.arrayBuffer()));
    group = new Uint8Array(await fetch("/data/group.bin").then((r) => r.arrayBuffer()));
  } catch { $("fatal").hidden = false; return; }
  groups = meta.groups;
  sizes = new Array(groups.length).fill(0);
  for (const g of group) sizes[g]++;
  $("thought-caption").textContent = CAPTION;

  let renderer = null;
  const es = new EventSource("/events");
  es.addEventListener("hello", (e) => {
    const h = JSON.parse(e.data);
    if (!renderer) {
      const big = new Uint8Array(h.n);
      for (const list of [h.roles.eyeL, h.roles.eyeR, h.roles.loomL, h.roles.loomR, h.roles.dn, h.roles.dan]) for (const i of list) big[i] = 1;
      renderer = createRenderer($("brain"), pos, group, groups.map((g) => g.color), big);
      requestAnimationFrame(function loop() { renderer.draw(); requestAnimationFrame(loop); });
    }
    curve = h.curve; events = h.events;
    applyStatus(h.status); renderMemory(); renderWeights(h.weights);
  });
  es.addEventListener("status", (e) => applyStatus(JSON.parse(e.data)));
  es.addEventListener("weights", (e) => renderWeights(JSON.parse(e.data)));
  es.addEventListener("episode", (e) => {
    const m = JSON.parse(e.data);
    curve.push(m.curve); events.push(m.event); lastEnded = m.curve.end;
    status.stats = m.stats; renderMemory();
  });
  es.addEventListener("frame", (e) => {
    const f = JSON.parse(e.data);
    const bin = atob(f.spikes), buf = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) buf[i] = bin.charCodeAt(i);
    if (renderer) renderer.flash(new Uint32Array(buf.buffer));
    lastFrame = f;
    rewardAvg += 0.1 * ((f.reward || 0) - rewardAvg);
    updateBars(f);
    updateThought(f);
  });
  es.onerror = () => { $("st-beamng").textContent = "Fliegenhirn getrennt"; $("st-beamng").className = "chip bad"; };

  buildBars(); buildBlock(); buildLegend(); wireButtons();
  window.addEventListener("resize", () => drawCurve($("curve"), curve));
}

function applyStatus(s) {
  status = { ...status, ...s };
  const b = $("st-beamng");
  b.textContent = status.beamng ? "BeamNG verbunden" : "BeamNG getrennt";
  b.className = `chip ${status.beamng ? "ok" : "bad"}`;
  const sp = $("st-speed");
  const pct = Math.round((status.speed || 0) * 100);
  sp.textContent = status.timeScale < 1 ? `Zeitlupe ${Math.round(status.timeScale * 100)} % · Gehirn ${pct} %` : `Echtzeit ${pct} %`;
  sp.className = `chip ${status.timeScale < 1 || pct < 90 ? "warn" : ""}`;
  $("st-spikes").textContent = fmt.format(status.spikesPerSec || 0);
  const d = $("drive");
  d.textContent = status.driving ? "Stopp – ich fahre selbst" : "Fliege übernimmt";
  d.classList.toggle("stop", !!status.driving);
  setToggle("learning", status.learning, "Lernen");
  setToggle("dopamine", status.dopamine, "Dopamin");
  for (const b2 of $("block").children) b2.setAttribute("aria-checked", String(b2.dataset.key === status.block));
  const badge = $("badge");
  const blocked = BLOCK_CHOICES.find(([k]) => k === status.block);
  const off = [];
  if (status.block && status.block !== "none") off.push(`${blocked ? blocked[1] : status.block} ausgeschaltet`);
  if (status.dopamine === false) off.push("Dopamin aus");
  if (status.learning === false) off.push("Lernen aus");
  badge.hidden = !off.length; badge.textContent = off.join(" · ");
  if (status.stats) renderMemory();
}

function setToggle(id, on, label) { const b = $(id); b.setAttribute("aria-pressed", String(!!on)); b.textContent = `${label}: ${on ? "an" : "aus"}`; }

function buildBars() {
  const ul = $("bars");
  window._bars = BAR_KEYS.map((key) => {
    const g = groups.find((x) => x.key === key);
    if (!g) return null;
    const li = document.createElement("li");
    li.innerHTML = `<span></span><span class="track"><span class="fill"></span></span><span class="val">–</span>`;
    li.children[0].textContent = g.name;
    const fill = li.querySelector(".fill"); fill.style.background = g.color;
    ul.append(li);
    return { id: g.id, fill, val: li.querySelector(".val"), rate: 0 };
  }).filter(Boolean);
}

function updateBars(f) {
  const sec = Math.max(0.001, f.simMs / 1000);
  for (const b of window._bars) {
    const inst = f.counts[b.id] / Math.max(1, sizes[b.id]) / sec;
    b.rate += 0.3 * (inst - b.rate);
    const x = Math.log10(Math.max(b.rate, BAR_MIN) / BAR_MIN) / Math.log10(BAR_MAX / BAR_MIN);
    b.fill.style.transform = `scaleX(${Math.max(0, Math.min(1, x))})`;
    b.val.textContent = `${b.rate < 10 ? fmt1.format(b.rate) : fmt.format(Math.round(b.rate))}`;
  }
}

let shownThought = "";
function updateThought(f) {
  const s = f.senses || {};
  const text = thoughts.pick({
    driving: !!status.driving, ended: lastEnded, obstacle: s.obstacle ?? 40,
    danger: f.danger || 0, steer: f.ctrl ? f.ctrl.steer : 0, rewardAvg,
  }, performance.now() / 1000);
  lastEnded = null;
  if (text === shownThought) return;
  shownThought = text;
  const el = $("thought");
  el.classList.add("changing");
  setTimeout(() => { el.textContent = text; el.classList.remove("changing"); }, 150);
}

function buildBlock() {
  const box = $("block");
  for (const [key, label] of BLOCK_CHOICES) {
    const b = document.createElement("button");
    b.dataset.key = key; b.textContent = label; b.setAttribute("role", "radio");
    b.onclick = () => cmd("block", key).then(() => note(key === "none" ? "Alle Gehirnregionen an." : `${label} ausgeschaltet.`)).catch((e) => note(e.message, true));
    box.append(b);
  }
}

function buildLegend() {
  const ul = $("legend");
  for (const key of BAR_KEYS) {
    const g = groups.find((x) => x.key === key);
    if (!g) continue;
    const li = document.createElement("li"); li.textContent = g.name; li.style.setProperty("--c", g.color); ul.append(li);
  }
}

function renderMemory() {
  const st = status.stats || {};
  $("m-episodes").textContent = fmt.format(st.episodes || 0);
  $("m-practice").textContent = `${fmt.format(Math.round((st.practiceSec || 0) / 60))} min`;
  $("m-best").textContent = `${fmt.format(Math.round(st.best || 0))} m`;
  const trained = (status.trainedIn || []).map((x) => (x === "2d" ? "2D-Übungsstrecke" : "BeamNG")).join(" + ");
  $("m-name").textContent = `Fliege: ${status.memoryName === "neu" ? "neu geschlüpft" : status.memoryName}${trained ? ` · geübt in ${trained}` : ""}`;
  const ul = $("events"); ul.textContent = "";
  for (const ev of events.slice(-5).reverse()) { const li = document.createElement("li"); li.textContent = ev.text; li.className = ev.end; ul.append(li); }
  drawCurve($("curve"), curve);
}

function renderWeights(w) {
  if (!w) return;
  const fill = (id, list) => { const ol = $(id); ol.textContent = ""; for (const x of list) { const li = document.createElement("li"); li.textContent = x.key.replace("|left", " (L)").replace("|right", " (R)"); ol.append(li); } };
  fill("w-left", w.left); fill("w-right", w.right);
}

let pending = null;
function ask(text, action) {
  pending = action; $("confirm-text").textContent = text; $("confirm").hidden = false;
}

function wireButtons() {
  $("drive").onclick = () => cmd(status.driving ? "stop" : "start").catch((e) => note(e.message, true));
  $("set-start").onclick = () => cmd("setStart").then(() => note("Startpunkt gesetzt (wo das Auto gerade steht).")).catch((e) => note(e.message, true));
  $("reset").onclick = () => cmd("reset").catch((e) => note(e.message, true));
  $("learning").onclick = () => cmd("learning", !status.learning).catch((e) => note(e.message, true));
  $("dopamine").onclick = () => cmd("dopamine", !status.dopamine).catch((e) => note(e.message, true));
  $("new-fly").onclick = () => ask("Neue Fliege? Das Gelernte der jetzigen Fliege geht verloren (vorher speichern!).", () => cmd("newFly").then(() => { note("Eine neue Fliege ist geschlüpft."); curve = []; events = []; renderMemory(); }));
  $("load-fly").onclick = () => ask("Erfahrene Fliege laden? Die jetzige Fliege wird ersetzt.", () => cmd("loadMemory", "erfahren").then(() => note("Erfahrene Fliege geladen.")));
  $("save-fly").onclick = () => cmd("saveMemory").then((r) => note(`Gespeichert als „${r.saved}“.`)).catch((e) => note(e.message, true));
  $("confirm-yes").onclick = () => { $("confirm").hidden = true; const a = pending; pending = null; if (a) a().catch((e) => note(e.message, true)); };
  $("confirm-no").onclick = () => { $("confirm").hidden = true; pending = null; };
  $("how").onclick = () => $("explain").showModal();
}

start();
