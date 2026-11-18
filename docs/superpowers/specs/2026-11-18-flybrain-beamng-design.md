# Fliegenhirn fährt – design

A BeamNG.drive mod in which the complete FlyWire fruit-fly brain (139,255 neurons, snapshot 783) drives a car, learns to drive better, and is shown live on a second screen: a map of the whole brain lighting up, active regions, what it "thinks" (interpretation) and what it "remembers".

Status: design, 2026-11-18. Deadline: live school presentation in about one week; the exact date is not fixed and may move. If time runs short, extras are cut (§10 order = priority order), never the core loop.

**Presentation setup (from the author):**
- Live slot of **up to 15 minutes** with BeamNG running. The fly should **learn live from scratch** in that time; "load the experienced fly" is the comparison and the fallback.
- Display: a **Samsung Flip** (big touchscreen TV), treated as one large screen. BeamNG runs windowed next to the dashboard on that screen; the dashboard must be readable from the back of a classroom (large text) and its buttons usable by touch.
- **Testing in BeamNG:** the builder can't operate BeamNG. The author starts BeamNG and runs in-game tests when asked (about once or twice a day); the builder reads BeamNG's log files. Everything that can be proven without BeamNG (offline training ground, a fake-BeamNG UDP stub) is proven first, so each in-game test is short and targeted.

---

## 1. Why

This is a school project combining **biology** and **philosophy**, built on the fly-brain project the author presented last year (`fly-music/`, lessons in `FLYWIRE-LESSONS.md`).

- **Biology question:** *What can a connectome explain about a brain, and what remains open?* The author puts the fly brain into a simulation/game and watches how it behaves. The mod is an experiment: it should make visible both what the wiring alone produces and what we had to add because the wiring doesn't contain it (learning, slow chemical messengers like dopamine, a body, the car interface).
- **Philosophy question:** *Should we let machines do our work?* The fly does our work (driving). It is a "machine" made from a copy of a real animal brain. The mod should provide evidence for that discussion: how well it does the job, when it fails, how much practice it needs, and how little we can see *why* it does what it does.

**Success** = in class, on the author's laptop, BeamNG is running live, a fly brain is visibly in control of a car, it visibly improves, and the brain map shows which parts are active. It must not fall over during the presentation.

## 2. Goals, non-goals, anti-goals

**Goals**
1. The whole connectome runs in real time (same LIF model as fly-music, Shiu et al. 2024) and controls a car in BeamNG live.
2. The fly **learns**: its driving measurably improves over minutes of practice, through a dopamine-like reward signal.
3. **Live dashboard** (browser, German): whole-brain map, region activity bars, "Was denkt die Fliege?" (interpretation), "Was weiß die Fliege?" (memory), learning curve.
4. **Experiments switchable live** to answer the biology question (see §6).
5. **Saved memory**: a trained fly can be saved and loaded, so the presentation can show a new fly vs. an experienced fly, and has a fallback if live learning is slow.
6. Clean repo, publishable on GitHub later.

**Non-goals**
- Biological realism of the car interface. Flies don't drive; the senses-to-neurons and neurons-to-pedals mapping is our design, and the UI says so.
- Learning inside the mushroom body (option B, rejected: built for smells, too slow to show in a week).
- Camera/pixel vision. The fly gets compact road-relative senses, not rendered images.
- Multiplayer, multiple flies, high speed, many maps.
- Writing the presentation itself.

**Anti-goals** (would make it a failure even if it works)
- **Fake behaviour.** The car must actually be driven by the simulated neurons + learned readout, never by BeamNG's AI or a hidden controller. No hand-tuned "cheats" that make it look good. If something is our addition, the UI says so.
- Claiming feelings. "Thoughts" are labelled as interpretation of activity, as in fly-music.
- Fragility on stage: needing more than one click/one start step, needing internet, crashing, or the brain going into runaway.

## 3. Constraints

- **One week.** Scope accordingly; the core loop (brain drives car + learns + dashboard) first, extras after.
- **Hardware:** the author's Windows 11 laptop (Ryzen 7 class), running BeamNG and the brain at the same time. Fly-music ran the whole brain in real time with ~0.45 s compute per simulated second at max input; BeamNG will compete for CPU.
- **Offline**, German UI, start with one double-click (`Start.bat`).
- **BeamNG**: installed via Steam at `C:\Program Files (x86)\Steam\steamapps\common\BeamNG.drive`; user folder `%LOCALAPPDATA%\BeamNG\BeamNG.drive`. BeamNG mods are Lua and far too slow for the brain, so the brain runs outside. BeamNG ships LuaSocket (`lua/common/libs/luasocket`), so a game-engine (GE) Lua extension can do UDP to localhost.
- Tools available: Node 24, Python 3.14. No npm dependencies if avoidable (fly-music used none).
- Data: FlyWire Codex 783 from `https://storage.googleapis.com/flywire-data/codex/data/fafb/783/` (no account). Fly-music's prebuilt binaries are in `fly-music/app/data/` (pos, group, CSR indptr/indices/weights, rootids). New lists need `classification.csv.gz`, `consolidated_cell_types.csv.gz`, `neurons.csv.gz` (small) — the raw CSVs are not on disk.
- All the lessons in `FLYWIRE-LESSONS.md` apply, especially: modulators (DA/SER/OCT) get no fast synapses; always test "activity stops after input stops"; long runs on several seeds; profile before optimising; hidden browser tabs pause `requestAnimationFrame`; `SO_EXCLUSIVEADDRUSE` on Windows ports.

## 4. Approaches considered

| | Approach | Trade-off |
|---|---|---|
| **A (chosen)** | Whole brain in Node; learning happens at the interface between descending neurons and the car controls, driven by a dopamine-like reward | Whole brain visible and genuinely in the loop; learning is fast enough to see in minutes; the learning part is clearly "our addition", which itself answers the biology question |
| B | Learning in the mushroom body (dopamine-gated KC→MBON plasticity) | Most biological, but the MB is built for odour memory; unlikely to produce visibly better driving in a week; risky live |
| C | Only the vision-to-motor subnetwork (a few thousand neurons) | Easier and faster, but loses "the whole fly brain lives in BeamNG" and the brain map looks mostly empty |

The author picked **A**.

## 5. Architecture

Three parts, one machine, all localhost:

```
 BeamNG.drive (Lua GE extension "flybrain")          Node "brain" process                     Browser dashboard
 ─────────────────────────────────────────           ──────────────────────────────           ────────────────────
 every ~50 ms: read car + road state     ──UDP──▶    senses → spike rates of input neurons     whole-brain map (WebGL)
   (road offset L/R, heading error,                  LIF sim of all 139k neurons, real time    region bars
    obstacle distance, speed, off-road,              DN activity → readout → steer/throttle    "Was denkt die Fliege?"
    crashed/stuck)                                   reward → dopamine → learning              "Was weiß die Fliege?"
 apply steer/throttle/brake to car       ◀──UDP──    episode logic, memory save/load  ──SSE──▶ learning curve, buttons
 reset car to start on command                                                    ◀──HTTP──  (commands)
```

- **Brain process (Node).** One process, no npm dependencies: runs the simulation (reusing `fly-music/app/js/sim-core.js`, unchanged physics), talks UDP to BeamNG, serves the dashboard over HTTP and streams state with Server-Sent Events, accepts commands by HTTP POST. Replaces fly-music's Python server. The simulation runs in a `worker_threads` worker so the network side stays responsive; paced to real time like `sim-worker.js`.
- **BeamNG mod.** A GE Lua extension (`lua/ge/extensions/flybrain.lua` + `scripts/flybrain/modScript.lua` to auto-load), installed as an unpacked mod folder in the user's BeamNG mods directory by an install script. It reads the player vehicle's state, computes the senses (§7), sends them, receives controls and applies them to the player vehicle (e.g. via `queueLuaCommand` → `input.event`), and handles reset/teleport. If the brain stops sending, the car brakes to a stop (safety).
- **Dashboard (browser).** Reuses fly-music's WebGL renderer (`render.js`) and region bars; German UI in fly-music's visual style. Designed to be shown side by side with BeamNG or on a second screen/projector.

## 6. Experiments (biology question)

Switchable live from the dashboard, each a concrete result for the presentation:

1. **Lernen an/aus** – with learning off, the readout is frozen: the fly drives with whatever it has (new or saved). Shows the wiring alone doesn't improve.
2. **Neue Fliege / Erfahrene Fliege** – reset memory vs. load a saved trained memory. Same wiring, different behaviour → memory isn't in the connectome.
3. **Gehirnregion ausschalten** – silence one functional group (e.g. Sehen, Lernen/Gedächtnis, Orientierung, Flucht) by blocking its neurons; watch driving change. Shows what the wiring does explain (which parts matter).
4. **Dopamin aus** – no reward signal reaches the brain/readout: no learning. Shows the role of the modulator the wiring data can't model as a fast synapse.

## 7. Senses → neurons (our design, labelled as such)

Inputs are set as Poisson spike rates on chosen sensory neurons (same mechanism as `Sim.setDrive`), per side of the head:

- **Road position, left/right "eye":** how close the left/right road edge is (or how far the car is off-centre to each side) drives visual input neurons on that side of the brain. Stronger = edge closer on that side.
- **Heading error / curve ahead:** a look-ahead point on the road (e.g. 15–20 m ahead) left or right of the car's heading adds drive to the corresponding side.
- **Obstacle / wall ahead (looming):** distance from forward raycasts drives looming detectors `LC4` / `LPLC2` (escape pathway) – this also lets the escape circuits light up visibly before a crash.
- **Speed** may drive a small motion-sensitive population (optional).

Which visual neurons count as the left/right "eye" input is chosen from the data (e.g. photoreceptors R7/R8 and/or early optic-lobe cell types, split by `side`), so that each side reaches the central brain. The builder verifies this choice with the feasibility check (§10, step 1).

## 8. Neurons → car, and learning (our addition, labelled as such)

- **Readout features:** firing rates of the descending neurons (`super_class == descending`, roughly 1,300 neurons, left and right), smoothed over ~100–200 ms, possibly pooled by cell type and side to reduce noise.
- **Controls:** `steer = tanh(Σ w_s·rate + bias)`, `throttle` from a second learned weight set, clipped to a low maximum speed (~30–40 km/h) so the fly has time to react and crashes are mild. Brake from looming/escape activity is allowed only if it comes through the learned readout as well (no hard-coded braking except the safety stop when the brain is disconnected).
- **Starting point:** small random weights (a "new fly" is clumsy). Optionally a weak biological prior for known steering DNs (e.g. `DNa02` left/right) – builder's call, must be disclosed in the UI if used.
- **Learning rule:** reward-modulated plasticity (node-perturbation / REINFORCE with eligibility traces): exploration noise on the controls, eligibility = correlation of noise with DN features, weight change = learning rate × (reward − baseline) × eligibility. This is a three-factor rule (pre activity × post action × dopamine), the same form proposed for dopamine-gated learning in insects.
- **Reward = dopamine:** positive for staying on the road and making progress along it, negative for leaving the road, hitting something, or getting stuck. The reward is **also injected as spikes into the brain's dopaminergic neurons** (PAM cluster for reward, PPL1 for punishment) so the dashboard visibly shows "Dopamin" firing. These DANs have no fast synapses (lesson), so this doesn't destabilise the network – it's for visibility and honesty; the effect of dopamine is the plasticity in the readout.
- **Episodes:** an episode ends on crash, off-road for > ~2 s, stuck, or a time limit; the car is reset to the start. Each episode is logged (distance, duration, reason for ending).
- **The brain must do the work (honesty check, assistant's call):** bias terms are limited (no constant steering offset; throttle bias capped well below what's needed to drive), and a required check is a "brain-off" run: with all brain activity silenced the trained fly must fail clearly. The dashboard's "Gehirnregion ausschalten" uses the same mechanism, so this can be shown live.
- **Where the experienced fly is trained (assistant's call):** pre-train in the 2D training ground, then fine-tune in BeamNG itself in real time; the memory file used in class must have been trained or fine-tuned in BeamNG.
- **Target:** visible improvement within ~5–10 minutes of practice on the chosen track, so that it fits the 15-minute slot with time to explain. If that turns out infeasible, present the trained fly plus a short live learning phase.

## 9. Memory and "thoughts" (dashboard)

- **"Was weiß die Fliege?" (memory):** number of practice runs, total practice time, best and recent distance, a learning curve (distance per episode), a short list of memorable events ("Run 12: von der Straße abgekommen nach 140 m"), and a visual of the learned weights: which descending neurons now steer left vs. right (top N cell types). Saved to / loaded from a JSON file; "Neue Fliege" resets it.
- **"Was denkt die Fliege?" (interpretation):** short German sentences derived from current activity (e.g. Sehen + Flucht high → "Da kommt etwas auf mich zu!"; Dopamin-Belohnung → "Das war gut."; Bewegung asymmetric → "Ich lenke nach links."), always labelled *Interpretation, keine echten Gedanken* – like fly-music's mood picker.
- **Brain map:** whole brain, front view, neurons flash when they spike (fly-music renderer), coloured by functional group; input neurons and descending neurons visibly marked; a "Dopamin" group added. Region bars relative to rest (fly-music `RegionMeter`).
- Status: connected to BeamNG yes/no, sim speed (real time %), spikes/s.

## 10. Order of work (one week) and risk checks

1. **Feasibility check first (day 1):** in Node, drive left-eye vs. right-eye inputs and confirm (a) activity reaches descending neurons, (b) the DN pattern differs between left and right, (c) activity stops after input stops, (d) real time is held with load. If DNs don't differentiate left/right, adjust which neurons are inputs, or – disclosed – read out from a broader set of side-specific neurons.
2. **Offline training ground:** a tiny 2D car-on-a-track simulator in Node, running the same senses/readout/learning code faster than real time. Proves learning works, tunes learning rate/reward without BeamNG, and can pre-train a memory file. (Fly-music lesson: a separate offline tuning tool pays off.)
3. **BeamNG mod + UDP bridge**, live closed loop.
4. **Dashboard.**
5. **Experiments, save/load, Start.bat, install script, README.**
6. **Long live rehearsal** on the author's laptop (the author does this; an AI can't check a visible long run).

## 11. Repo layout and cleanup

The repo root is `Flywire.NG/`. Proposed layout:

```
Flywire.NG/
  brain/            Node: server, sim worker, senses, readout+learning, episodes, memory
  dashboard/        browser UI (HTML/CSS/JS, WebGL renderer)
  beamng-mod/       the BeamNG mod (unpacked mod folder) + install script
  prep/             Python data prep (build_data.py, groups.py, new lists for inputs/DNs/DANs)
  data/             generated brain data (gitignored; built by prep or downloaded)
  memories/         saved fly memories (a trained one may be committed for the presentation)
  test-js/, tests/  tests
  docs/             this design, the plan
  Start.bat, README.md, FLYWIRE-LESSONS.md
```

Code reused from `fly-music/` is copied into this layout. `fly-music/` (its own git history; already cleaned of `.venv`, caches, tool folders and the MP3s, which went to the Recycle Bin) stays as the separate earlier project. Whether it is published alongside is the author's choice later.

## 12. Calls made by the assistant (author can overrule)

- Brain runs in Node (not Python/Brian2), reusing fly-music's engine; no npm dependencies; SSE instead of WebSockets.
- Inputs are compact road senses, not camera images.
- Learning sits in the DN→controls readout with a three-factor dopamine rule; DANs are stimulated only for visibility.
- Low speed cap; automatic episode reset.
- German UI and German README.
- Map: a BeamNG map with a simple closed road with gentle curves (candidates: `driver_training`, `automation_test_track`, `gridmap_v2`); the builder picks after testing. Vehicle: a small, stable car.

## 13. Left to the builder

- Exact input cell types per side, exact reward weights, learning rate, smoothing windows, pooling of DN features.
- How the Lua side measures road edges (BeamNG `map` road graph / `findClosestRoad`, raycasts).
- UDP message format, ports (avoid collisions; reuse the "already running?" check from fly-music's server).
- Dashboard layout details within fly-music's style.
