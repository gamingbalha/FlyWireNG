# Fliegenhirn fährt – Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The whole FlyWire fly brain (139,255 neurons) drives a car in BeamNG.drive live, learns to drive better through a dopamine-like reward, and is shown on a German live dashboard.

**Architecture:** One Node process ("brain") runs the LIF simulation in a worker thread (reusing fly-music's `sim-core.js`), turns road senses from BeamNG into input spike rates, reads descending-neuron activity out into steering/throttle through a learned readout, and learns with a three-factor reward rule. It talks UDP to a BeamNG GE Lua extension and serves a browser dashboard (HTTP + Server-Sent Events). A 2D training ground in Node proves learning before BeamNG is involved.

**Tech Stack:** Node 24 (ES modules, `node:test`, `worker_threads`, `dgram`, `http`; no npm dependencies), Python 3.14 + numpy for data prep (`pytest`), BeamNG.drive 0.40 GE Lua (LuaSocket), WebGL2 + plain JS for the dashboard.

**Spec:** `docs/superpowers/specs/2026-11-18-flybrain-beamng-design.md`

## Global Constraints

- No npm dependencies. Python prep may use numpy and pytest only.
- UI text and README in **German**. "Gedanken" are always labelled *Interpretation, keine echten Gedanken*. Everything that is our addition (senses mapping, readout, learning) is labelled as such in the UI.
- The car is only ever driven by brain activity through the readout. No BeamNG AI, no hidden controller, no hard-coded braking except the safety stop when the brain is disconnected.
- Neuron model unchanged from fly-music: `dt 0.5 ms, vRest −52, vTh −45, τm 20, τsyn 5, tRef 2.2, delay 1.8, wSyn 0.275, restShift 0.5`, DA/SER/OCT have no fast synapses.
- Speed cap **35 km/h** (applied in the readout's throttle and by the Lua side cutting throttle above it).
- Control loop **20 Hz** (every 50 ms senses in, controls out).
- Ports: HTTP dashboard **8770** (try 8770–8780, reuse the running app if it answers `/api/status`), brain listens UDP **47100**, BeamNG mod listens UDP **47101**, all on 127.0.0.1. On Windows bind with `SO_EXCLUSIVEADDRUSE` semantics (Node: `exclusive: true` for http; for dgram detect "already running" via `/api/status`).
- Dashboard: readable from the back of a classroom on a Samsung Flip (base font ≥ 20 px, key numbers ≥ 40 px), all buttons ≥ 64 px tall, touch-friendly; no hover-only interactions.
- Offline: nothing fetched from the internet at runtime.
- Bias limits: steering bias |b| ≤ 0.05; throttle bias ≤ 0.15 (not enough to move the car by itself on flat road).
- `fly-music/` stays a separate project with its own git history; the root repo ignores it.

## Review Focus

1. **BeamNG paused, in a menu, alt-tabbed, or the user resets the car by hand** → senses stop or jump. Expected: brain marks "BeamNG getrennt" after 500 ms without senses and stops learning; Lua side brakes to a stop after 500 ms without controls; a teleport jump of > 20 m is not counted as progress. Tests in Task 7 and Task 8.
2. **The brain falls behind real time** because BeamNG uses the CPU. Expected: controls still flow at 20 Hz using the latest features; rates are computed per simulated time, not wall time; the dashboard shows the real-time %. Test in Task 4 (features by sim ms) and Task 7.
3. **Dashboard reloaded or opened twice mid-run.** Expected: brain and learning continue unaffected; each client gets the stream; the new client gets current memory + learning curve immediately. Test in Task 8.
4. **Missing, corrupt, or incompatible memory file** when loading "Erfahrene Fliege". Expected: a German message, the current fly keeps running. Test in Task 5.
5. **Runaway activity during long learning sessions** (DAN stimulation, strong looming input). Expected: activity returns to rest within 1 s of all input stopping, also after 10 min of driving input on 3 seeds. Test in Task 3.

---

## File structure

```
Flywire.NG/
  .gitignore                 data/, memories/*.json except memories/erfahren.json, fly-music/, node_modules, __pycache__, .pytest_cache
  package.json               {"type":"module","scripts":{"test":"node --test \"test-js/*.test.mjs\""}}
  Start.bat                  starts the brain server, opens dashboard
  README.md                  German: what it is, honesty notes, setup, how to present
  FLYWIRE-LESSONS.md         (exists)
  prep/
    build_data.py, groups.py copied from fly-music (default --out data/)
    build_roles.py           writes data/roles.json (input/output/DAN neuron lists)
    fetch_data.py            downloads the Codex CSVs needed into data/raw/
    requirements.txt         numpy, pytest
  tests/
    test_build_roles.py
  brain/
    sim-core.js              from fly-music + setBlocked()
    senses.js                senses → input rates
    readout.js               DN features, controls, learning, memory (de)serialisation
    episode.js               reward, episode end, stats + event log
    brain-worker.js          worker_threads: paced sim, drive, block, features out
    control-loop.js          ties senses → worker → readout → controls each 50 ms (no I/O)
    server.js                HTTP + SSE + commands + UDP bridge + memory files
    track2d.js               2D training-ground car + track producing the same senses
    tools/feasibility.mjs    left/right check + calm-down check (Task 3)
    tools/train2d.mjs        offline training run (Task 6)
    tools/install-mod.mjs    copies beamng-mod/flybrain into the BeamNG mods folder
  beamng-mod/flybrain/
    scripts/flybrain/modScript.lua
    lua/ge/extensions/flybrain.lua
  dashboard/
    index.html, style.css
    main.js                  SSE client, layout, buttons
    render.js                fly-music renderer + marked inputs/DNs/DANs
    regions.js               fly-music RegionMeter
    thoughts.js              activity → German interpretation sentences
    charts.js                learning curve, steering-weights bars
  test-js/
    helpers.mjs              tiny synthetic networks (from fly-music)
    sim-core.test.mjs, senses.test.mjs, readout.test.mjs, episode.test.mjs,
    control-loop.test.mjs, server.test.mjs, track2d.test.mjs, thoughts.test.mjs
  data/                      generated (gitignored)
  memories/                  saved flies; erfahren.json committed once trained in BeamNG
  docs/
```

## Shared data formats (used across tasks)

**Senses** (BeamNG → brain, and track2d → control loop), JSON over UDP, one message per 50 ms:
```json
{"t":"senses","seq":123,"time":12.35,
 "edgeL":3.1,"edgeR":0.8,          // m from car centre to left/right road edge (0 or negative = beyond edge)
 "aheadAngle":-0.12,               // rad, angle from car heading to road centre 18 m ahead (+ = right)
 "obstacle":25.0,                  // m to nearest static hit of 3 forward rays (±20°), 40 = nothing
 "speed":8.4,                      // m/s
 "onRoad":true, "crashed":false,   // crashed = damage increased since last message or speed dropped >5 m/s in 0.2 s
 "progress":0.42,                  // m moved along the road since last message (≤ 0 if backwards; 0 if jump > 20 m)
 "pos":[x,y,z]}
```
**Controls** (brain → BeamNG): `{"t":"ctrl","seq":123,"steer":-0.3,"throttle":0.4,"brake":0}` with steer ∈ [−1,1], throttle/brake ∈ [0,1].
**Commands** (brain → BeamNG): `{"t":"reset"}` (teleport to start pose), `{"t":"setStart"}` (store the current pose as start), `{"t":"release"}` (stop sending inputs; player drives).
**roles.json:** `{"eyeL":[idx…],"eyeR":[…],"loomL":[…],"loomR":[…],"dn":[{"i":idx,"type":"DNa02","side":"left"}…],"danReward":[…],"danPunish":[…],"groupNames":{…}}`.
**Memory file:** `{"version":1,"created":iso,"featureKeys":["DNa02|left",…],"wSteer":[…],"bSteer":n,"wThrottle":[…],"bThrottle":n,"stats":{"episodes":n,"practiceSec":n,"best":n},"curve":[{"ep":1,"dist":m,"sec":s,"end":"offroad"}…],"events":[…],"trainedIn":["2d","beamng"]}`.

---

### Task 0: Repo skeleton and reused code

**Files:**
- Create: `.gitignore`, `package.json`, `prep/requirements.txt`
- Copy: `fly-music/app/js/sim-core.js` → `brain/sim-core.js`; `fly-music/test-js/helpers.mjs`, `sim-core.test.mjs` → `test-js/`; `fly-music/app/js/render.js`, `regions.js` → `dashboard/`; `fly-music/prep/build_data.py`, `groups.py` → `prep/`; `fly-music/tests/test_build_data.py`, `test_groups.py` → `tests/`; `fly-music/app/data/*` → `data/`

- [ ] **Step 1:** `git init` in `Flywire.NG/`, write `.gitignore` and `package.json` as in File structure; fix import paths in copied tests (`../brain/sim-core.js`, `../prep`); change `build_data.py` `DEFAULT_OUT` to `ROOT/"data"` and `DEFAULT_SRC` to `ROOT/"data"/"raw"`.
- [ ] **Step 2:** Run `npm test` and `python -m pytest tests -q` (create `.venv` from `prep/requirements.txt` first). Expected: all copied tests pass.
- [ ] **Step 3:** Commit `chore: repo skeleton with engine reused from fly-music`.

### Task 1: Roles – which neurons are eyes, motor outputs and dopamine

**Files:**
- Create: `prep/fetch_data.py`, `prep/build_roles.py`, `tests/test_build_roles.py`

**Interfaces:**
- Produces: `data/roles.json` (format above); `build_roles(src: Path, rootids: np.ndarray) -> dict`.

- [ ] **Step 1: Write failing tests** with a tiny fixture (written in the test to `tmp_path` as `.csv.gz`: ~12 neurons):
  - `test_eye_inputs_split_by_side`: photoreceptor types `R7`, `R8` (and `R1-6` if present) with `side` left/right land in `eyeL`/`eyeR` respectively; none in both.
  - `test_looming_lc4_lplc2`: `LC4`, `LPLC2` by side → `loomL`/`loomR`.
  - `test_dn_list`: every `super_class == "descending"` neuron appears once in `dn` with its `primary_type` and side; missing type → `"DN?"`.
  - `test_dans`: `class == "DAN"` neurons whose type starts with `PAM` → `danReward`, `PPL1` → `danPunish`.
  - `test_indices_follow_rootids`: indices are positions in `rootids.bin` order.
- [ ] **Step 2:** `python -m pytest tests/test_build_roles.py -q` → FAIL (module missing).
- [ ] **Step 3:** Implement `fetch_data.py` (downloads `neurons`, `classification`, `consolidated_cell_types`, `connections`, `coordinates` `.csv.gz` from `https://storage.googleapis.com/flywire-data/codex/data/fafb/783/` into `data/raw/`, skipping existing files) and `build_roles.py` (CLI `--src data/raw --data data`). Eye-input rule: photoreceptors (`R1-6`, `R7*`, `R8*`) by side; if fewer than 150 per side are present, add lamina monopolar types `L1`–`L3` by side, and print which rule was used.
- [ ] **Step 4:** Tests pass. Run `python prep/fetch_data.py` then `python prep/build_roles.py`; it prints counts per role. Expected: each of eyeL/eyeR ≥ 150, loomL/loomR > 0, dn ≈ 1,300, danReward > 0, danPunish > 0.
- [ ] **Step 5:** Commit `feat(prep): roles for eyes, looming, DNs and DANs`.

### Task 2: Blocking neurons in the simulator

**Files:** Modify `brain/sim-core.js`; Test `test-js/sim-core.test.mjs`

**Interfaces:** Produces `Sim.setBlocked(mask: Uint8Array)` – blocked neurons never spike and are never driven (used for "Gehirnregion ausschalten" and the brain-off check).

- [ ] **Step 1:** Test `blocked neurons stay silent and stop propagation`: chain net 0→1→2 (helpers), drive 0 at 500 Hz, block 1 → neuron 2 never spikes; unblock → 2 spikes within 100 ms.
- [ ] **Step 2:** `npm test` → FAIL.
- [ ] **Step 3:** Implement: blocked neurons are skipped in the drive loop and in integration (keep `v` at rest, `g` decays).
- [ ] **Step 4:** `npm test` → PASS; existing sim tests still pass.
- [ ] **Step 5:** Commit `feat(sim): block neuron sets`.

### Task 3: Feasibility gate (stop and report if it fails)

**Files:** Create `brain/tools/feasibility.mjs`

**Interfaces:** Consumes `data/*.bin`, `data/roles.json`, `Sim`. Produces a printed report; no library code.

- [ ] **Step 1:** Script runs four conditions, 3 s simulated each, seeds 1–3: (a) eyeL at 150 Hz, (b) eyeR at 150 Hz, (c) loomL+loomR at 100 Hz, (d) silence. Report: total DN spike rate per condition; number of DN types whose left-minus-right rate difference flips sign between (a) and (b) ("lateralised DNs"); rate in the last 1 s after input stops; steps/s achieved.
- [ ] **Step 2:** Calm-down soak: 10 min simulated of alternating random eye/loom input (changing every 0.5–3 s, 0–200 Hz) plus DAN drive pulses at 50 Hz, then 2 s silence; seeds 1–3. Report the rate in the final 1 s.
- [ ] **Step 3:** Run `node brain/tools/feasibility.mjs`. **Pass criteria:** (a)/(b) each produce DN activity > 0; ≥ 10 lateralised DN types; silence and post-input rate < 1 % of the driven rate on all seeds; ≥ 2,000 steps/s (real time) under (a). **If any criterion fails, stop and report to the human partner** with the numbers and one proposed change (e.g. add lamina types, raise input rate, broaden readout to visual projection neurons – disclosed in UI). Do not continue to Task 6 until it passes or the human partner rules.
- [ ] **Step 4:** Save the report to `docs/feasibility.md`; commit `test: feasibility of eyes→DNs and calm-down`.

### Task 4: Senses → input rates, and DN features

**Files:** Create `brain/senses.js`, `test-js/senses.test.mjs`

**Interfaces:**
- Produces: `sensesToDrive(s: Senses, roles) -> { idx: Uint32Array, rates: Float32Array }`; `MAX_RATE = 200` (Hz).
- Produces: `class DnFeatures { constructor(roles, tauMs = 150); addSpikes(spikes: Uint32Array, simMs: number); vector() -> Float32Array; keys: string[] }` – pooled per `type|side`, exponential rate estimate in Hz using simulated ms.

- [ ] **Step 1: Tests**
  - `edge closer on left drives left eye harder`: `edgeL 0.5, edgeR 3.5` → mean eyeL rate > mean eyeR rate; mirrored input mirrors rates.
  - `road curving right adds right-eye drive`: `aheadAngle +0.3` vs `0` → eyeR rates rise, eyeL unchanged.
  - `obstacle looming`: `obstacle 5` → loom rates > `obstacle 30`; `40` → 0.
  - `rates bounded`: any input → all rates in [0, 200]; off-road (`edgeL ≤ 0`) → eyeL at MAX.
  - `features use simulated time`: same spikes delivered as one 100 ms batch or ten 10 ms batches → equal `vector()` within 1 %.
  - `features pool by type and side`: two `DNa02|left` neurons spiking at 10 Hz each → that key reads 10 Hz.
- [ ] **Step 2:** `npm test` → FAIL.
- [ ] **Step 3:** Implement. Mapping (our design): eye rate = `MAX_RATE · clamp(1 − edge/4 m)` for that side, plus `MAX_RATE · clamp(|aheadAngle|/0.5)·0.5` on the side the road bends to; loom rate = `MAX_RATE · clamp((40 − obstacle)/35)²`. Constants exported for the UI explanation.
- [ ] **Step 4:** `npm test` → PASS. Commit `feat(brain): senses to input rates and DN features`.

### Task 5: Readout, learning and memory

**Files:** Create `brain/readout.js`, `test-js/readout.test.mjs`

**Interfaces:**
- Produces: `class Readout { constructor(keys: string[], opts); act(features: Float32Array, explore: boolean, speedMs: number) -> {steer, throttle, brake}; reward(r: number, dtSec: number); learning: boolean; toMemory(stats) -> object; static fromMemory(obj, keys) -> Readout /* throws MemoryError with German message */ }`.
- Opts defaults: `lr 0.02`, `noiseSteer 0.25`, `noiseThrottle 0.15`, `traceTauSec 1.0`, `baselineTauSec 3.0`, feature normalisation by running mean/std (frozen when learning is off), new-fly weights `N(0, 0.01)`.

- [ ] **Step 1: Tests**
  - `learns a toy steering task`: features = 2 synthetic keys whose rates encode a target `x` (left/right); reward = −|steer − x|; after 3,000 steps with learning on, mean |error| < 30 % of the start.
  - `no learning when off`: same run with `learning = false` → weights unchanged.
  - `zero reward signal = no drift`: reward constant 0 → weight norm change < 5 %.
  - `bias caps`: after training on a task that rewards constant steer 1, `|bSteer| ≤ 0.05`, `bThrottle ≤ 0.15`.
  - `brain-off gives no drive`: all-zero features → `throttle ≤ 0.15` and `|steer| ≤ 0.05`.
  - `memory roundtrip`: `fromMemory(toMemory())` reproduces `act()` outputs exactly (explore off).
  - `bad memory`: missing fields / version 99 / different `featureKeys` → throws `MemoryError` whose message is German (`/Gedächtnis/`).
  - `speed cap`: `act(f, false, 35 / 3.6)` → throttle 0 whatever the features.
- [ ] **Step 2:** `npm test` → FAIL.
- [ ] **Step 3:** Implement node-perturbation: `a = tanh(w·z + b) + noise`; trace `e ← e·exp(−dt/τ) + noise·z`; `w += lr·(r − r̄)·e`; `r̄` exponential average. Throttle = `sigmoid` form clipped to [0,1]; brake = `max(0, −throttleRaw)` path learned with the same rule. Clamp biases after each update.
- [ ] **Step 4:** `npm test` → PASS. Commit `feat(brain): learned readout with dopamine-like reward`.

### Task 6: Episodes, reward and the 2D training ground

**Files:** Create `brain/episode.js`, `brain/track2d.js`, `brain/control-loop.js`, `brain/tools/train2d.mjs`; Tests `episode.test.mjs`, `track2d.test.mjs`, `control-loop.test.mjs`

**Interfaces:**
- `class Episodes { update(s: Senses) -> { reward: number, ended: null | "offroad" | "crash" | "stuck" | "timeout" }; stats(); curve; events }` – reward per message: `+0.1 · progress` (m), `−0.02` while off-road, `−1` once on leaving the road, `−2` on crash; ends: off-road > 2 s, crash, speed < 0.5 m/s for 5 s, or 120 s.
- `class Track2D { constructor(seed); step(ctrl, dtSec) -> Senses; reset() }` – closed loop road 8 m wide: rounded rectangle 200 × 120 m with corner radius 30 m, one static wall block somewhere off-road; simple bicycle model, max 35 km/h.
- `class ControlLoop { constructor({ worker | sim, roles, readout, episodes }); tick(senses) -> { ctrl, reward, ended } }` – each 50 ms: drive from senses, advance sim 50 ms (offline: synchronous `sim.step`; live: the worker), update features, readout.reward, readout.act.

- [ ] **Step 1: Tests**
  - episode: `progress sums to reward`, `jump > 20 m not rewarded` (progress 0), `offroad 2 s ends episode with "offroad"`, `stuck 5 s ends`, `stats.best tracks longest distance`, `event text is German`.
  - track2d: `straight throttle moves forward and stays on road for 3 s`; `full steer leaves the road within 10 s`; `senses within documented ranges`; `deterministic per seed`.
  - control loop with a fake sim (helpers net) and fake readout: `tick returns controls every call`, `episode end triggers reset callback`.
- [ ] **Step 2:** `npm test` → FAIL; implement; `npm test` → PASS.
- [ ] **Step 3: Learning proof.** `node brain/tools/train2d.mjs --minutes 15 --seed 1` runs the real brain on Track2D as fast as the CPU allows, prints a line per episode, saves `memories/train2d.json`, and at the end runs a brain-off check (all neurons blocked) for 3 episodes. **Pass:** mean distance of the last 10 episodes ≥ 3 × the first 10; brain-off mean distance < 25 % of the trained mean. Tune `lr`, noise and reward weights (globally, never per run) until it passes on seeds 1–3; record the final values and any deviation in `docs/rulings.md`. If it can't pass after reasonable tuning, stop and report with the curves.
- [ ] **Step 4:** Commit `feat(brain): episodes, 2D training ground, learning proof`.

### Task 7: Live brain worker

**Files:** Create `brain/brain-worker.js`; Test `test-js/control-loop.test.mjs` (extend)

**Interfaces:** Worker messages in: `init {net, roles, params}`, `drive {idx, rates}`, `block {mask}`, `pause`, `resume`. Out every 50 ms: `frame {spikes: Uint32Array, simMs, wallMs}`. Paced to real time like fly-music's `sim-worker.js` (`MAX_LAG_MS 250`).

- [ ] **Step 1:** Test `worker paces near real time and reports simMs`: start with the helpers net, run 1 s wall → total `simMs` within 900–1,100. Test `falls behind gracefully`: with a deliberately slow step (option `slowMs`) frames still arrive every ~50 ms and `simMs < wallMs`.
- [ ] **Step 2:** FAIL → implement → PASS.
- [ ] **Step 3:** Commit `feat(brain): real-time worker`.

### Task 8: Server – UDP bridge, dashboard stream, commands, memory files

**Files:** Create `brain/server.js`; Test `test-js/server.test.mjs`

**Interfaces:**
- `startServer({ httpPort, udpPort, beamngPort, dataDir, memDir, sim?: "real"|"fake" }) -> Promise<{ close(), port }>`.
- HTTP: `GET /` → `dashboard/`, `GET /data/*` → brain data for the renderer, `GET /events` (SSE: `hello {meta, roles summary, memory summary, curve}`, `frame {spikes base64, groups, dnLR, controls, senses, reward, thought-input}` at ~10 Hz, `episode {…}`, `status {beamng: bool, realtimePct, spikesPerSec}`), `GET /api/status`, `POST /api/cmd {cmd, arg}` with `cmd ∈ start | stop | learning | newFly | loadMemory | saveMemory | block | dopamine | reset`.
- UDP: receives Senses on 47100, sends controls/commands to 127.0.0.1:47101.

- [ ] **Step 1: Tests** (fake sim to keep them fast):
  - `fake BeamNG gets controls`: a dgram client sends senses every 50 ms → receives `ctrl` with matching `seq` within 200 ms.
  - `disconnect`: stop sending → after 500 ms `status.beamng === false` and learning paused (`readout.reward` not called).
  - `two SSE clients both stream; reconnect gets hello with curve`.
  - `loadMemory bad file → 400 with German message, fly unchanged`; `saveMemory then loadMemory roundtrip`.
  - `second server start detects running app via /api/status` and returns its port.
  - `block group "sehen"` sets the mask on the worker.
  - `dopamine off` → reward still computed for the curve but not given to the readout and DANs not driven.
- [ ] **Step 2:** FAIL → implement → PASS. DAN drive: reward > 0 → `danReward` at `min(200, 400·r)` Hz for 200 ms; reward < 0 → `danPunish` likewise.
- [ ] **Step 3:** Manual check: `node brain/server.js --fake-beamng` (built-in Track2D sends senses over UDP) and open the dashboard URL; car state flows. Commit `feat(brain): server, UDP bridge, SSE, memory files`.

### Task 9: BeamNG mod

**Files:** Create `beamng-mod/flybrain/scripts/flybrain/modScript.lua`, `beamng-mod/flybrain/lua/ge/extensions/flybrain.lua`, `brain/tools/install-mod.mjs`

**Interfaces:** Consumes the UDP protocol above. GE extension `flybrain` with `onExtensionLoaded`, `onUpdate(dtReal, dtSim)`, `onExtensionUnloaded`.

- [ ] **Step 1:** `modScript.lua`: `setExtensionUnloadMode("flybrain", "manual"); extensions.load("flybrain")`.
- [ ] **Step 2:** `flybrain.lua`: LuaSocket UDP (`socket.udp()`, `setsockname("127.0.0.1", 47101)`, `settimeout(0)`); every 50 ms of sim time with a player vehicle and not paused: compute senses and send to 47100. Road: `map.findClosestRoad(pos)` → nodes `n1,n2`; centre segment from `map.getMap().nodes[n].pos`, half-width from node `radius`; `edgeL/edgeR = halfWidth ∓ signedLateralOffset`. Ahead: `findClosestRoad(pos + dir·18)` → projected centre point → signed angle. Obstacle: `castRayStatic(pos + up·0.8, dir rotated −20°/0°/+20°, 40)` → min. Crash: damage (`map.objects[vid].damage`) increase > 50 or speed drop > 5 m/s in 0.2 s. Progress: forward speed · dt when on road, 0 on a teleport jump > 20 m.
- [ ] **Step 3:** Apply controls: `veh:queueLuaCommand(string.format("input.event('steering',%f,'FILTER_DIRECT') input.event('throttle',%f,'FILTER_DIRECT') input.event('brake',%f,'FILTER_DIRECT')", …))`; throttle 0 above 35 km/h. If no `ctrl` for 500 ms: throttle 0, brake 0.5 (safety stop). `reset` → `spawn.safeTeleport(veh, startPos, startRot)`; `setStart` stores current pose; `release` stops overriding inputs. Log with `log('I','flybrain',…)` on connect/disconnect.
- [ ] **Step 4:** `install-mod.mjs` copies to `%LOCALAPPDATA%/BeamNG/BeamNG.drive/current/mods/unpacked/flybrain/` (prints the path; overwrites only that folder).
- [ ] **Step 5: Author test (checkpoint with the human partner).** Give them a short checklist: run `node brain/tools/install-mod.mjs`, start the brain with `Start.bat`, start BeamNG, load the chosen map (try `driver_training` first, then `automation_test_track`), spawn a small car, press "Startpunkt setzen" and "Fliege übernimmt" on the dashboard; report what happens. Read `%LOCALAPPDATA%/BeamNG/BeamNG.drive/current/beamng.log` for `flybrain` lines. Fix and repeat. **Done when:** senses on the dashboard match what the car does (edge distances shrink when driving toward an edge, left/right not swapped), controls move the car, reset works, and pausing BeamNG triggers "BeamNG getrennt". Record the chosen map and car in `docs/rulings.md`.
- [ ] **Step 6:** Commit `feat(mod): BeamNG GE extension and installer`.

### Task 10: Dashboard

**Files:** Create `dashboard/index.html`, `style.css`, `main.js`, `thoughts.js`, `charts.js`; Modify `dashboard/render.js`; Test `test-js/thoughts.test.mjs`

**Interfaces:** Consumes the SSE events from Task 8. `pickThought(groupRel: Record<key, number>, dnLR: {left, right}, reward: number, ended: string|null, nowSec) -> { text: string }` with a minimum display time of 2 s per thought (like fly-music's `MoodPicker`).

- [ ] **Step 1: Tests** for `thoughts.js`: looming + Flucht high → `"Da ist etwas vor mir!"`; positive reward streak → `"Das läuft gut."`; DN left ≫ right → `"Ich lenke nach links."`; just ended `offroad` → `"Oh – von der Straße abgekommen."`; all near rest → `"Ruhig geradeaus."`; same input within 2 s → no change.
- [ ] **Step 2:** FAIL → implement `thoughts.js` → PASS.
- [ ] **Step 3:** Layout (landscape, designed to sit next to a windowed BeamNG on one big screen, e.g. dashboard ~45 % width): top status line (BeamNG verbunden ✓/✗, Echtzeit %, Spikes/s); large brain map (render.js; input neurons, DNs and DANs drawn slightly larger, "Dopamin" in gold); region bars (fly-music style; groups Sehen, Flucht/Schreck, Bewegung, Lernen/Gedächtnis, Orientierung, Dopamin); "Was denkt die Fliege?" panel with the label *Interpretation, keine echten Gedanken*; "Was weiß die Fliege?" panel (Fahrten, Übungszeit, Bestweite, last 5 events, learning curve, top-5 left/right steering DN types); controls row (Task 11). A "Was ist echt, was haben wir hinzugefügt?" info dialog listing: wiring = FlyWire data; senses mapping, readout and learning = our addition; dopamine acts via the readout, DAN flashes are for visibility.
- [ ] **Step 4:** Check in the browser pane with `--fake-beamng`: map animates, panels update, no console errors; check at 1920×1080 and at 960 px width (half screen). Commit `feat(dashboard): live brain map, thoughts, memory, learning curve`.

### Task 11: Experiments, start-up and docs

**Files:** Modify `dashboard/main.js`, `dashboard/index.html`; Create `Start.bat`, `README.md`

- [ ] **Step 1:** Buttons (≥ 64 px, German): `Fliege übernimmt` / `Stopp (ich fahre)`, `Startpunkt setzen`, `Zurück zum Start`, `Lernen: an/aus`, `Dopamin: an/aus`, `Neue Fliege`, `Erfahrene Fliege laden`, `Fliege speichern`, `Gehirnregion ausschalten` (choice: keine, Sehen, Flucht/Schreck, Lernen/Gedächtnis, Orientierung, Ganzes Gehirn). "Neue Fliege" and "laden" ask for confirmation in-page (no `confirm()` popups). Active experiment shown as a big badge on the brain map.
- [ ] **Step 2:** `Start.bat`: `chcp 65001`, `cd /d "%~dp0"`, title "Fliegenhirn fährt", `node brain\server.js`, `pause` on error. Server opens the dashboard in the default browser, or reuses the running app.
- [ ] **Step 3:** `README.md` in German: what it is (biology + philosophy questions), honesty notes, setup (Node, Python only for data prep, `fetch_data.py`, `build_data.py`, `build_roles.py`, install mod), presenting (Start.bat → BeamNG → map → car → Startpunkt → Fliege übernimmt), troubleshooting (BeamNG getrennt, Windows firewall prompt for localhost, battery mode slows the brain), credits/sources from `FLYWIRE-LESSONS.md`, data licence note (FlyWire CC-BY).
- [ ] **Step 4:** Full `npm test` and `pytest` pass. Commit `feat: experiments, Start.bat, README`.

### Task 12: Train the experienced fly in BeamNG and rehearse (with the human partner)

- [ ] **Step 1:** Author runs a 20–30 min BeamNG session starting from `memories/train2d.json` with learning on; save as `memories/erfahren.json` (`trainedIn` includes `"beamng"`). Then a run with "Ganzes Gehirn" blocked: the car must clearly fail.
- [ ] **Step 2:** Author rehearses the 15-minute flow from a cold start: new fly learning live for ~8 min, load the experienced fly, one region switched off, dopamine off. Report anything odd; fix; commit `chore: experienced fly trained in BeamNG`.
- [ ] **Step 3:** Final whole-repo review by a fresh reviewer.
