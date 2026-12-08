# FlyWire connectome projects: what we learned

Everything important from two projects that run the **whole fruit-fly brain** (FlyWire connectome, 139,255 neurons) as a live simulation. Written so a next project can start here instead of rediscovering everything.

| Project | What it does | Folder |
|---|---|---|
| **Fliegenhirn hört Musik** | Music → antenna (hearing) neurons → live 3D brain map in the browser | `fly-music/` |
| **Fliegenhirn fährt** | The brain sees the road in BeamNG.drive, drives a car and learns to drive with dopamine-like reward; live dashboard of the brain, its "thoughts" and its memory | this repo (`brain/`, `beamng-mod/`, `dashboard/`) |

Short version of the most important lessons:
1. **The connectome alone does not make a working brain.** It needed cell properties that aren't in the wiring diagram (fatigue/adaptation, slow modulators), or it either stays silent or explodes into "everything on" forever.
2. **Always test "does it calm down after the input stops?", for a long time, on several seeds.**
3. **Choose input neurons by measuring**, not by name. The photoreceptors are almost unconnected in the data.
4. **Learning from a single reward over hundreds of outputs doesn't work.** Split it into specific signals (punishment for steering, reward for throttle), like the fly's own dopamine neurons.
5. **Whole brain on one laptop ≈ 35–100 % of real time.** Plan for slow motion or a smaller input.
6. **Prove the brain does the work:** compare with the brain switched off.

---

## 1. The data

### Where it comes from
- **Codex repo** (`github.com/murthylab/codex`) is the code for the Codex web app. **It does not contain the data.** The data is downloaded from Google Cloud Storage:
  `https://storage.googleapis.com/flywire-data/codex/data/fafb/783/<file>`
- Snapshot **783** (Oct 2023) is the public release. A direct download is about 195 MB, and no account is needed. Script: `prep/fetch_data.py`.

| File | What's in it |
|---|---|
| `neurons.csv.gz` | 139,255 neurons, predicted neurotransmitter (`nt_type`) plus a score per transmitter (`ach_avg`, `gaba_avg`, `glut_avg`, `da_avg`, `ser_avg`, `oct_avg`) |
| `connections.csv.gz` | 3.87 M rows of `pre, post, neuropil, syn_count, nt_type`, **one row per neuron pair per brain region** |
| `classification.csv.gz` | flow / super_class / class / sub_class / side |
| `consolidated_cell_types.csv.gz` | `primary_type`, e.g. `JO-B`, `T4b`, `DNp01`, `pC1a`, `Mi1` |
| `coordinates.csv.gz` | position `[x y z]` in nm. **238,910 rows for 139,255 neurons**, so take one per neuron |
| `labels`, `cell_stats`, `nblast`, `connectivity_tags` | extras |
| `neuron_db.pickle.gz` (127 MB) | the Codex app's own index; not needed |

### Facts worth knowing
- **Brain only, no nerve cord.** (flyproject.io shows 158k neurons because it includes the nerve cord, which uses different data: BANC/MANC.)
- **The connections file is thresholded:** every neuron *pair* has **at least 5 synapses** (summed over regions): 2,700,513 pairs, 34.2 M synapses. Individual rows can be smaller. Weaker connections, synapse positions and meshes come from Zenodo or the CAVE API.
- **Sum rows per pair** to get the real connection strength (our CSR ends up with 2,665,283 edges after dropping modulator synapses).
- **19,658 neurons have no `nt_type`.** About half still have transmitter scores, and by those **two thirds are inhibitory or modulatory**, so don't default them to excitatory. The rest have no scores and no outgoing connections.
- Transmitter counts: ACh 82,298 · GABA 16,017 · GLUT 19,605 · SER 1,021 · DA 584 · OCT 72 · none 19,658.
- **The optic lobes dominate:** about 97k of 139k neurons are visual. Any whole-brain picture is mostly eyes.
- Coordinates: FlyWire's y-axis points **down**, so flip it for a front view.
- **Kenyon cells are packed very densely** (164 cell bodies in one spot): additive glow becomes a white blob unless base brightness is low.
- **Search the type list before assuming a name exists.** Some famous names are missing (no `vPN1`, no `P1_*`).

### Useful cell types (counts in snapshot 783)
| Role | Types | Count |
|---|---|---|
| Hearing | `JO-A` (94), `JO-B` (299); JO-C/E sense wind and gravity | 1,122 JO total |
| Eye, first stage | photoreceptors R1–R8 | **almost no outgoing edges (~1.4 each)**: useless as input |
| Eye, lamina | L1–L5 | too weakly connected onward |
| Eye, used as input | medulla **`Mi1` + `Tm3`** (ON pathway) | 1,682 left / 1,655 right |
| Looming (approaching object) | `LC4`, `LPLC2` | 162 / 152 |
| Escape | `DNp01` (giant fiber), `DNp02/04/06/11` | |
| Descending neurons (brain → body) | all `DN*` | **1,305**, ~930 `type|side` groups |
| Steering-related DNs that reacted to left/right vision | `DNa01`, `DNa04`, `DNa06`, `DNa10`, `DNb01`, `DNb05` | |
| Reward dopamine neurons | `PAM*` | 307 |
| Punishment dopamine neurons | `PPL1*` | 16 |
| Courtship | `pC1a–e`, `pC2la`, `vpoEN`, `aSP-f*`, `aSP-g*` | |
| Learning | Kenyon cells, `MBON`, `DAN` | |
| Navigation | central complex, e.g. `EPG` | |

### Our binary format (fast to load in JS)
`prep/build_data.py` + `prep/build_roles.py` write `data/`:
- CSR graph: `indptr.bin` (uint32, n+1), `indices.bin` (uint32 post-neuron), `weights.bin` (int16, **signed synapse count**: + excitatory, − inhibitory)
- `pos.bin` (float32 x,y normalised), `group.bin` (uint8 functional group), `rootids.bin` (uint64 FlyWire IDs), `meta.json` (counts, group names/colours)
- `roles.json`: neuron indices for eyes, looming, DNs (`{i,type,side}`), PAM, PPL1
- `data/` is git-ignored (regenerate with the three prep scripts).

---

## 2. Simulating the brain

Leaky integrate-and-fire model from **Shiu et al. 2024 (Nature)**:
`v_rest −52 mV, threshold −45, τm 20 ms, τsyn 5 ms, refractory 2.2 ms, delay 1.8 ms, 0.275 mV per synapse, dt 0.5 ms`; ACh excitatory, GABA/GLUT inhibitory. Our JS engine: `brain/sim-core.js`.

### ⚠️ The model sits near a tipping point
The connectome contains an **"everything on" state**: once reached, memory, navigation and smell circuits fire at 40–100 Hz forever, **even after the input stops**.

| Cause | What happened | Fix |
|---|---|---|
| Dopamine/serotonin/octopamine as fast excitatory synapses | 1.3 M spikes/s, never stopped | **No fast synapses** for modulators (they act slowly in real brains) |
| Unlabelled neurons defaulted to excitatory | too much excitation | use the **highest transmitter score** |
| Random background input to every neuron | central brain saturated | dropped |
| Uniform depolarisation +1.5 mV | loud input tipped it by chance after 4–13 s | +0.5 mV |
| **Strong visual input (Mi1+Tm3 ≥ 40 Hz)** | **~70,000 spikes/s forever, on every seed** | **spike-frequency adaptation ("fatigue")** |

### Fatigue (adaptation) was the key fix for vision
Each spike adds **2 mV** to an adaptation current that decays with **τ 200 ms**; it is subtracted from the membrane drive. Real neurons do this; the connectome can't tell you.

| Visual input | DN spikes/s | L/R-different DN types | Calms down after? |
|---|---|---|---|
| Photoreceptors 150 Hz | 0 | 0 | yes |
| Lamina 100 Hz | 26–84 | 2 | yes |
| Mi1+Tm3 20–30 Hz | 15–140 | 1 | yes |
| Mi1+Tm3 ≥ 40 Hz | 2,700–10,000 | 10–22 | **no** |
| Mi1+Tm3 100 Hz **+ fatigue** | 230–630 | 8–15 | **yes (0 spikes)** |

Without fatigue there are only two states: **"too little" or "everything"**. With it, input reaches the motor neurons side-specifically and the brain calms down. 5-minute stress test (max input + dopamine pulses): 0 spikes afterwards.

**Takeaways**
- **Always test "silence after input stops".** That single test catches runaway.
- **Test long and on several seeds**: 2-second tests passed, 30-second runs failed.
- Bursty, real input behaves differently from constant test input.
- Anything that raises excitability everywhere is dangerous.
- KC→KC synapses were *not* the cause.
- Make a **feasibility gate** before building the rest (`brain/tools/feasibility.mjs`): does input reach the output, side-specifically, and calm down afterwards? It saved days.

### What different inputs actually reach
- **Sound:** hearing, then escape and movement (DNs). Courtship, memory, navigation, smell stay silent.
- **Vision (Mi1+Tm3):** many visual areas, then left/right-specific DNs. A group that contains the stimulated neurons always looks strongest, so say so on the display.

---

## 3. Giving the brain a body (lessons from "Fliegenhirn fährt")

### Senses → neurons
- **Input = Poisson spikes at a rate** on a set of neurons. Left eye = left Mi1/Tm3, etc.
- A **background rate (40 Hz on both eyes)** is needed; otherwise the eyes are silent in the middle of the road and nothing moves.
- Road edge closer → that eye's rate rises (max 100 Hz; more saturates and costs speed).
- **Check the sign of every mapping with a hand-written rule first.** Our bend mapping was backwards (in a right bend the *outer* edge, the left one, must excite the *left* eye). A simple "steer away from the brighter eye" rule only drove properly (920 m in 2 min) after the fix.
- Looming (approaching obstacle) → LC4/LPLC2, rate ∝ ((40 − distance)/35)².

### Neurons → actions (readout)
- Read **descending neurons (DNs)**, pooled by `type|side` (≈ 930 features), as smoothed firing rates (τ 150 ms).
- A **learned linear readout** maps them to steer and throttle. The brain itself is fixed (the connectome); learning happens only at the DN → car interface. Say this honestly: *the wiring diagram can't learn in this model; the "muscles" learn to read it.*
- **Bias limits:** the readout's constant term is capped (steer 0.05, throttle 0.05) so the car can't drive without brain activity. 15 % throttle already moves a BeamNG car on its own.

### Learning: what failed and what worked
| Attempt | Result |
|---|---|
| One reward (progress), node perturbation over all ~930 features, both outputs | **Didn't learn**; collapsed to standing still |
| No penalty for standing still | Fly learns "standing is safest" |
| **Two dopamine channels** (below) | Learns on every seed |

What works (`brain/readout.js`):
- **Punishment like PPL1** when an edge is within 2 m on one side → trains **steering** directly (associative: features active during "danger right" learn "steer left"). Analogy: the classic heat-box experiment.
- **Reward like PAM** for progress (+0.1 per metre) → trains **throttle** with normalised node perturbation (noise, eligibility trace 0.5 s, running baseline).
- Penalties: off road −0.4/s, leaving road −1, crash −2, **stuck −2**, **slow −0.4/s**.
- Episodes end after 2 s off road, 5 s stuck, or 120 s; then reset to the start point.
- **Exploration noise** for steering is smooth (Ornstein-Uhlenbeck, τ 0.5 s), not white noise.
- **"Restless" exploration**: at standstill, pedal noise ×4. Without it one seed froze for 19 runs at 0 m.
- **Brake dead zone 0.2**, otherwise noise keeps braking.
- Normalise features (centred for steering, divided by mean+spread for throttle), or the learning rate depends on how loud the brain is.
- Visualise learning signals in the brain: the server drives PAM/PPL1 neurons when reward/punishment happens (display only).

### Prove it with numbers
2D training track (`brain/tools/train2d.mjs`, 10 simulated minutes, real brain):

| Seed | First 10 runs | Last 10 runs | Best | Brain off |
|---|---|---|---|---|
| 1 | 35 m | 319 m | 1,087 m | 0.8 m |
| 2 (with restless fix) | 41 m | 289 m | 1,016 m | 69 m* |
| 3 | 66 m | 238 m | 914 m | 0.8 m |

*the capped pedal bias alone creeps the car forward; still ~10 % of the trained fly.

In BeamNG: 64 runs over ~16 min of practice, best 339 m.

**Pass criteria we used:** last 10 ≥ 3× first 10, and "brain off" (all neurons blocked) < 25 % of the trained fly. Run several seeds: one in three failed until the restless fix.

### Train fast in 2D first
A tiny 2D track with the same sensor/command format as the game (`brain/track2d.js`, `fake-beamng.mjs`) let us debug learning without the game, test everything automatically, and pre-train a fly.

---

## 4. Performance

- Full sweep over 139k neurons in JS ≈ 1.4 s per simulated second. **Only update active neurons** (not at rest): idle cost 1.7 s → 15 ms, same results. Fatigue keeps neurons active a bit longer, so include them while `a > 0`.
- Sort the active list now and then (cache), keep the hot loop small (no method calls / `this.x` inside).
- Anything that keeps every neuron active (random background) destroys this (9–11 s per sim second).
- **Hearing only:** real time on a Ryzen 7 laptop. **Full visual input:** 35–50 % of real time (up to 3.7 s compute per sim second at max load with other programs open).
- **Slow motion instead of lag:** the server measures brain speed and sets the game's time scale to match (`brain/timescale.js`: drop quickly, recover in 0.1 steps, minimum 0.25). From the fly's point of view the world runs at normal speed. Reset to 1 on stop.
- Run the brain in a **worker thread** (Node `worker_threads` / Web Worker), paced to real time.
- **Battery mode and other programs** slow it noticeably. Benchmarks only with nothing else running and the charger plugged in.
- WebGL2 point sprites draw 139k neurons easily; fade on the GPU from each neuron's "last spike time".

---

## 5. Architecture that worked for a game bridge

```
BeamNG (Lua mod) --UDP 47100: senses every 50 ms game time--> Node brain server
BeamNG (Lua mod) <--UDP 47101: steer/throttle/brake, reset, timeScale--
Node brain server --SSE /events--> dashboard (browser, big touchscreen)
dashboard --POST /api/cmd (JSON)--> server
```
- **Node with no npm dependencies** (`node:dgram`, `node:http`, `worker_threads`): nothing to install except Node. `Start.bat` to double-click.
- HTTP tries ports 8770–8780; detects an already running server.
- **Security for a local server:** only accept commands with a local `Host`/`Origin` and `Content-Type: application/json` (blocks CSRF and DNS rebinding). Use `execFile`, not `exec`.
- **Watchdog in both directions:** game stops the car if the brain is silent for 0.5 s and hands it back after 3 s; server notices when the game stops sending (paused) and shows "getrennt".
- **Memory = JSON files** (`memories/`): readout weights, feature keys, normalisation, learning curve, events, version number. Validate on load with a clear error message; never trust the file.
- **Fresh fly vs. experienced fly** as two buttons: great for a presentation.
- Block buttons ("switch off the eyes/dopamine") make experiments possible live.

---

## 6. BeamNG.drive specifics

- A GE Lua extension in `mods/unpacked/<name>/lua/ge/extensions/<name>.lua`, loaded by `scripts/<name>/modScript.lua` (`setExtensionUnloadMode` + `extensions.load`). Install = copy to `%LOCALAPPDATA%\BeamNG\BeamNG.drive\current\mods\unpacked\`.
- Log: `%LOCALAPPDATA%\BeamNG\BeamNG.drive\current\beamng.log` (filter by your log tag).
- Useful APIs: `map.findClosestRoad(pos)`, `map.getMap().nodes[id].pos/.radius` (road centre and half-width), `castRayStatic(origin, dir, max)`, `spawn.safeTeleport(veh, pos, quatFromDir(dir, up))`, `simTimeAuthority.set(scale)`, `Engine.Platform.getSystemTimeMS()` (wall clock), `jsonEncode/jsonDecode`, LuaSocket (`require('socket')`).
- Drive the player car with `veh:queueLuaCommand("input.event('steering', x, 2) ...")` (2 = direct filter). **Steering positive = right.**
- **Arcade gearbox trap:** braking at standstill shifts into reverse. Never brake below ~0.5 m/s; use the parking brake to hold.
- A teleport/reset looks like a crash (huge speed drop) and like huge progress: ignore jumps > 20 m.
- Cast obstacle rays along the car's own pitch, or they hit the road on slopes.
- Use wall clock (not `os.clock`) for timeouts; pausing (Esc) stops game time (`dtSim = 0`).
- Check the UDP port: if it's taken (second instance, fake game), back off and retry, don't spam the log.
- Good maps for learning: Driver Training, Automation Test Track. Small cars. Speed cap 35 km/h.

---

## 7. Windows / browser gotchas

- **Line endings:** files copied between projects had CRLF and broke scripted edits. Add `.gitattributes` (`* text=auto eol=lf`, `*.bat eol=crlf`, `*.bin binary`).
- Python `ThreadingHTTPServer` with `SO_REUSEADDR` lets a second server bind the same port on Windows; use `SO_EXCLUSIVEADDRUSE`.
- No `pkill` in Git Bash; use PowerShell `Stop-Process`.
- A hidden browser tab pauses `requestAnimationFrame`: measurements there are worthless.
- `file://` pages can't load data files: use a tiny local server.
- Microphone: ask for permission before changing the audio setup; a `MediaElementSource` can be created only once per element.
- Big touchscreen (Samsung Flip): base font ~20 px, buttons ≥ 64 px, confirm dialogs inside the page (no `confirm()`), no hover-only features.

---

## 8. Workflow lessons (working with AI)

- **Brainstorm → design doc → step-by-step plan → build test-first → final review by a fresh AI.** Each step caught things the next one would have missed.
- **Feasibility gate first** for anything scientific: the riskiest assumption ("does vision reach the motor neurons?") was false at first and needed fatigue.
- **Decision log ("rulings")**: every deviation from the plan with reason and what it costs if wrong. You can overrule them later.
- **Test-first caught real bugs**: blocked-neuron logic, slow-motion that never recovered, memory files with broken data, the bend sign error (via the hand-rule test).
- **Measure before optimising**; profile first.
- **The AI can't test the game itself.** Give it a short checklist to run once or twice a day, and let it read the game log afterwards.
- **Long training runs in the background** with a log file; don't wait in front of them.
- **Honesty rules up front:** no hidden driving AI, "thoughts" are labelled *"Interpretation, keine echten Gedanken"*, show the brain-off comparison, say what is simplified (eye input one stage deeper than biology, learning only at the readout, fatigue added).

---

## 9. What the projects say about the connectome (for presentations)

**What the connectome explains:** which neurons can reach which; that sound mostly reaches escape and movement; that left/right vision reaches left/right-specific motor neurons; that there are dedicated reward and punishment dopamine neurons to learn from.

**What stays open:**
- Cell properties (fatigue, timing, modulators) aren't in the wiring diagram, and the brain doesn't work without them.
- Synapse strengths are estimated from counts; transmitter types are predictions.
- Learning changes synapses, but the connectome is one snapshot of one fly.
- The body (nerve cord, muscles) is missing; we had to invent the DN → car mapping.
- Speed: one computer needs 2–3 s to imitate one second of a fly brain whose neurons all work in parallel.

---

## 10. Ideas for a next project

- **Other senses:** smell (olfactory receptor neurons → antennal lobe → mushroom body; good for learning experiments), taste (gustatory neurons → feeding), wind/gravity (JO-C/E), heat.
- **Classic learning experiments in a simulation:** odour + shock (PPL1) or odour + sugar (PAM) in the mushroom body; then test "does the fly avoid the odour?".
- **A walking body:** connect DNs to a simple 2D/3D insect or a physics engine (MuJoCo has a fruit-fly body model: "flybody").
- **Graph analysis in Python** (`pandas`, `scipy.sparse`, `networkx`): shortest paths eye → DN, hub neurons, motifs; compare left/right symmetry.
- **Brian2** (Python) is the reference simulator Shiu et al. used: slower, easier for experiments.
- **Let an LLM explain live activity** from active cell types and regions (keep the "interpretation" label).
- **GPU simulation** (WebGPU/CUDA) to reach real time with full vision.
- **More data:** synapse positions/meshes (Zenodo, CAVE API, needs an account); nerve cord (BANC/MANC).

### Checklist for any new project
1. Load data → check counts (139,255 neurons; 2,700,513 pairs).
2. Transmitter signs: scores for unlabelled neurons; **no fast synapses for DA/SER/OCT**.
3. **Feasibility gate:** silence stays silent → input reaches your output neurons → **activity stops after input stops** → long runs on several seeds. Add fatigue if it runs away.
4. Pick input neurons by measured connectivity, not by name.
5. Check every sensor/motor sign with a hand-written rule before learning.
6. Learning: specific reward/punishment signals, penalty for doing nothing, smooth exploration, bias caps.
7. Prove it: learning curve on several seeds + brain-off comparison.
8. Profile before optimising; plan for slow motion.

---

## Key sources
- Dorkenwald et al. 2024, *Nature*: FlyWire whole-brain connectome
- Schlegel et al. 2024, *Nature*: cell types and annotations
- Shiu et al. 2024, *Nature*: "A Drosophila computational brain model reveals sensorimotor processing" (the LIF model)
- Eckstein et al. 2024, *Cell*: neurotransmitter predictions
- Codex: `codex.flywire.ai` · data: `storage.googleapis.com/flywire-data/codex/data/fafb/783/`
- In this repo: `docs/feasibility.md` (vision findings), `docs/superpowers/specs/` and `plans/` (design and plan), `.superpowers/sdd/flybrain/progress.md` (rulings, local only)
