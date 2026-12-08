# FlyWireNG – a fruit-fly brain learns to drive

**The complete brain of a fruit fly – all 139,255 neurons of the [FlyWire](https://flywire.ai) connectome – drives a car in BeamNG.drive, learns to drive better with dopamine-like reward, and you watch live which parts of its brain are active.**

> Deutsche Kurzfassung: [README.de.md](README.de.md) · German UI ("Fliegenhirn fährt")

A school project combining two questions:
- **Biology:** What can a connectome (the wiring diagram of a brain) explain about a brain – and what stays open?
- **Philosophy:** Should we let machines do our work?

No driving AI, no hidden autopilot: every steering and pedal command comes from spikes of simulated neurons. Switch the brain off and the car stops.

---

## Contents
- [How it works](#how-it-works)
- [How a fixed connectome can learn](#how-a-fixed-connectome-can-learn)
- [What is real, what we added](#what-is-real-what-we-added)
- [Results](#results)
- [Requirements](#requirements)
- [Setup](#setup)
- [Running it](#running-it)
- [The dashboard](#the-dashboard)
- [Troubleshooting](#troubleshooting)
- [Project structure](#project-structure)
- [Technical details](#technical-details)
- [Development and tests](#development-and-tests)
- [Limitations](#limitations)
- [Sources and license](#sources-and-license)

---

## How it works

```
 BeamNG.drive                      Brain server (Node.js)                       Dashboard (browser)
┌──────────────┐  UDP, every 50 ms ┌───────────────────────────────────────┐ SSE ┌───────────────────┐
│ Lua mod      │ ── road edges, ─▶ │ senses → eye neurons (Mi1, Tm3)        │ ──▶ │ live brain map     │
│ measures the │    bend, obstacle │        → looming neurons (LC4, LPLC2)  │     │ "what the fly      │
│ road around  │                   │ 139,255-neuron spiking simulation      │     │  thinks"           │
│ the car      │ ◀─ steer, gas, ── │ descending neurons → learned readout   │ ◀── │ learning curve,    │
│              │    brake, reset,  │ dopamine-like reward / punishment      │ cmd │ memory, buttons    │
│              │    slow motion    │                                        │     │                    │
└──────────────┘                   └───────────────────────────────────────┘     └───────────────────┘
```

1. **Senses.** The BeamNG mod measures every 50 ms of game time how far the left and right road edges are, where the road bends, and whether an obstacle is ahead.
2. **Eyes.** These measurements become firing rates on real visual neurons of the connectome: medulla **Mi1 + Tm3** cells of the left and right eye (40 Hz background, up to 100 Hz when an edge comes close) and the looming detectors **LC4 + LPLC2** for obstacles.
3. **Brain.** The whole brain is simulated as spiking neurons (leaky integrate-and-fire model of Shiu et al. 2024) in steps of 0.5 ms. The signal travels through the real wiring.
4. **Motor output.** The brain's **descending neurons** (1,305 cells that send commands to the body, pooled into ~930 groups) are read out as firing rates.
5. **Readout.** A learned linear readout turns these rates into steering, throttle and brake.
6. **Learning.** Two dopamine-like signals adjust the readout (next section).
7. **Episodes.** Leaving the road, crashing or getting stuck ends a run; the car is reset to the start point and the fly tries again.

## How a fixed connectome can learn

The connectome never changes – all 139,255 neurons and their connections stay exactly as FlyWire measured them. **The fly learns to read its own brain.**

- The fixed brain already reacts differently when the road edge is close on the left vs. on the right: different descending neurons fire. It just doesn't "know" what that means for a car.
- Each group of descending neurons gets a weight for steering and for the pedal. At the start the weights are near zero: the fly drives randomly.
- **Punishment (like the fly's PPL1 dopamine neurons):** when the car gets within 2 m of an edge, all currently active groups learn "steer away from this side".
- **Reward (like the fly's PAM dopamine neurons):** progress along the road is rewarded; the fly tries small random pedal changes and keeps what led to more progress. Standing still and crawling are punished.
- This mirrors biology: real flies learn by changing the strength of specific connections where dopamine arrives (e.g. in the mushroom body), not by rewiring the whole brain. We learn at one place only: the step from descending neurons to the car, because the fly's body (nerve cord, muscles) is not in the data.

## What is real, what we added

| | |
|---|---|
| **Real (data)** | Wiring of 139,255 neurons and ~2.7 M connections (FlyWire snapshot 783), positions, predicted neurotransmitters (excitatory/inhibitory). |
| **Modelled** | Spiking of the neurons, model and parameters from Shiu et al. 2024 (*Nature*). |
| **Added: fatigue** | Spike-frequency adaptation (+2 mV per spike, τ 200 ms). Without it, strong visual input tips the model into a permanent "everything fires" state. Real neurons fatigue – the wiring diagram doesn't say so. See [docs/feasibility.md](docs/feasibility.md). |
| **Added: eyes** | Road measurements → Mi1/Tm3 and LC4/LPLC2. The photoreceptors themselves are barely connected in the data, so input enters one stage deeper. |
| **Added: steering wheel and pedals** | Learned readout from descending neurons to the car. |
| **Added: learning** | Reward/punishment signals modelled on PAM and PPL1 dopamine neurons. |
| **Interpretation** | "What the fly thinks" is our interpretation of its activity – shown with the label *"Interpretation, keine echten Gedanken"*. |

Dopamine, serotonin and octopamine neurons get no fast synapses (they act slowly in real brains); treating them as fast excitatory synapses makes the model run away.

## Results

Training on the built-in 2D test track, 10 simulated minutes, real brain (`brain/tools/train2d.mjs`):

| Seed | Avg. first 10 runs | Avg. last 10 runs | Best run | Brain switched off |
|---|---|---|---|---|
| 1 | 35 m | 319 m | 1,087 m | 0.8 m |
| 2 | 41 m | 289 m | 1,016 m | 69 m* |
| 3 | 66 m | 238 m | 914 m | 0.8 m |

\* the small, capped pedal bias alone lets the car creep forward; still ~10 % of the trained fly.

In BeamNG (Driver Training map): 64 runs in ~16 min of practice, best run 339 m.

Other findings ([docs/feasibility.md](docs/feasibility.md)):
- Left/right visual input reaches left/right-specific descending neurons (e.g. DNa01, DNa04, DNa06, DNb01, DNb05) – but only with fatigue.
- After a 5-minute stress test with maximum input, the brain calms down completely (0 spikes).
- A laptop (Ryzen 7) simulates the whole brain at ~35–50 % of real time with full visual input, so the game runs in automatic slow motion. For the fly, the world still runs at normal speed.

## Requirements

- **Windows** (tested on Windows 11)
- **[Node.js](https://nodejs.org) 22 or newer** – no npm packages needed
- **BeamNG.drive**
- **Python 3 with numpy** – only for the one-time data preparation
- ~1 GB free disk space, a reasonably fast CPU (the simulation uses one core for the brain)

## Setup

One time, in the project folder:

```bat
python -m venv .venv
.venv\Scripts\python -m pip install -r prep\requirements.txt
.venv\Scripts\python prep\fetch_data.py
.venv\Scripts\python prep\build_data.py
.venv\Scripts\python prep\build_roles.py
node brain\tools\install-mod.mjs
```

| Step | What it does |
|---|---|
| `fetch_data.py` | Downloads the FlyWire Codex tables (~200 MB, no account) from `storage.googleapis.com/flywire-data/codex/data/fafb/783/` into `data/raw/` |
| `build_data.py` | Builds the compact brain graph (`data/*.bin`, `meta.json`) |
| `build_roles.py` | Finds eye, looming, descending and dopamine neurons (`data/roles.json`) |
| `install-mod.mjs` | Copies the mod to `%LOCALAPPDATA%\BeamNG\BeamNG.drive\current\mods\unpacked\flybrain` |

The data is not part of this repository (`data/` is git-ignored).

## Running it

1. Plug in the charger and close heavy programs.
2. Double-click **`Start.bat`** – the brain server starts and the dashboard opens in the browser (`http://127.0.0.1:8770`).
3. Start BeamNG, check under *Mods* that **flybrain** is active, load a map with a road (e.g. **Driver Training** or **Automation Test Track**) and pick a small car.
4. Put the car on the road, facing along it. The dashboard shows **"BeamNG verbunden"**.
5. Press **Startpunkt setzen** (set start point), then **Fliege übernimmt** (fly takes over).
6. The fly drives off, leaves the road often at first and improves with every run.
7. **Stopp – ich fahre selbst** gives the car back to you at normal speed.

**Without BeamNG:** start the server, then run `node brain\tools\fake-beamng.mjs` – a simple 2D track that talks to the brain exactly like the game.

**Training offline (faster than the game):**
```bat
node brain\tools\train2d.mjs --minutes 10 --seed 1 --out memories\train2d.json
```

## The dashboard

Built for a large touchscreen (e.g. Samsung Flip): big buttons, German UI.

- **Live brain map:** all 139,255 neurons, glowing when they spike, coloured by function (seeing, escape, movement, learning, navigation, dopamine …).
- **Activity bars** per brain function (log scale).
- **"Was denkt die Fliege?"** – a thought line derived from senses and activity, e.g. *"Rechts wird es eng – nach links!"* (always labelled as interpretation).
- **Learning curve:** distance per run.
- **Memory:** events, best run, practice time; save the fly, load a saved one, start a new fly.
- **Experiments:** learning off, dopamine off, switch off brain regions (eyes, looming, dopamine, whole brain) – e.g. show that without the brain the car doesn't move.
- **Slow-motion indicator** with an explanation of why.

Saved flies live in `memories/` as JSON (`erfahren.json` = the "experienced fly" button).

## Troubleshooting

| Problem | Fix |
|---|---|
| **"BeamNG getrennt"** | Game paused, in a menu, or mod not active. Check *Mods* → `flybrain`. |
| **Game runs in slow motion** | Intended: the laptop can't simulate the whole brain in real time, so the game slows down to match. Charger and closing other programs help. |
| **Windows firewall asks** | Everything runs locally on 127.0.0.1; allowing it is safe. |
| **"Gehirndaten fehlen"** | Run the setup steps (data preparation). |
| **Port 47101 busy** | The fake track and BeamNG can't run at the same time; close one. |
| **Car drives backwards** | Shouldn't happen (the mod never brakes below 0.5 m/s); report with `%LOCALAPPDATA%\BeamNG\BeamNG.drive\current\beamng.log`. |

## Project structure

```
brain/
  sim-core.js        spiking simulation (LIF + fatigue), only active neurons are updated
  brain-worker.js    runs the simulation in a worker thread, paced to real time
  brain-data.js      loads data/*.bin
  senses.js          road measurements -> eye/looming firing rates; DN features
  readout.js         learned readout + the two dopamine learning rules
  episode.js         runs, rewards, penalties, events
  control-loop.js    senses -> brain -> readout -> controls
  track2d.js         2D training track with simple car physics
  timescale.js       automatic slow motion
  server.js          UDP bridge to BeamNG, HTTP/SSE for the dashboard, commands, memory files
  tools/             feasibility.mjs, train2d.mjs, fake-beamng.mjs, install-mod.mjs
dashboard/           index.html, main.js, render.js (WebGL brain map), thoughts.js, charts.js, style.css
beamng-mod/flybrain/ Lua mod (lua/ge/extensions/flybrain.lua, scripts/flybrain/modScript.lua)
prep/                Python data preparation (fetch, build graph, find neuron roles)
memories/            saved flies
docs/                feasibility study, design and implementation plan
test-js/, tests/     Node and Python tests
FLYWIRE-LESSONS-NEU.md   everything we learned, for the next FlyWire project
```

## Technical details

**Neuron model** (Shiu et al. 2024): v_rest −52 mV, threshold −45 mV, τm 20 ms, τsyn 5 ms, refractory 2.2 ms, synaptic delay 1.8 ms, 0.275 mV per synapse, dt 0.5 ms. Plus fatigue: +2 mV adaptation per spike, τ 200 ms.

**Data format:** CSR graph – `indptr.bin` (uint32), `indices.bin` (uint32), `weights.bin` (int16, signed synapse count), plus `pos.bin`, `group.bin`, `rootids.bin`, `meta.json`, `roles.json`.

**Neuron roles:** eyes = Mi1+Tm3 (1,682 left / 1,655 right), looming = LC4+LPLC2 (162 / 152), descending neurons 1,305, PAM 307, PPL1 16.

**Learning:**
- Steering: associative punishment (edge within 2 m), centred features, smooth Ornstein-Uhlenbeck exploration (τ 0.5 s).
- Throttle: normalised node perturbation with eligibility trace (0.5 s) and running baseline.
- Rewards: +0.1/m progress; off road −0.4/s, leaving road −1, crash −2, stuck −2, slow −0.4/s.
- A run ends after 2 s off road, 5 s stuck or 120 s.
- Safety: bias caps (steer and throttle 0.05) so the car can't drive without brain activity; speed cap 35 km/h; brake dead zone; extra pedal exploration at standstill.

**Communication:** UDP 47100 (to brain) / 47101 (to game), JSON messages; HTTP on 8770–8780 with Server-Sent Events (`/events`) and `POST /api/cmd`. Commands are only accepted from local pages with a JSON content type.

**Safety in the game:** the mod stops the car if the brain is silent for 0.5 s and hands control back after 3 s; it never brakes at standstill (the arcade gearbox would reverse).

## Development and tests

```bat
npm test
.venv\Scripts\python -m pytest tests
node brain\tools\feasibility.mjs
```

- `npm test` – 83 Node tests (simulation, senses, learning, episodes, server, dashboard logic).
- `pytest` – 38 Python tests for data preparation.
- `feasibility.mjs` – does visual input reach the descending neurons, side-specifically, and does the brain calm down afterwards?

Design and plan: [docs/superpowers/specs](docs/superpowers/specs) and [docs/superpowers/plans](docs/superpowers/plans). Lessons for future projects: [FLYWIRE-LESSONS-NEU.md](FLYWIRE-LESSONS-NEU.md).

## Limitations

- The connectome is one snapshot of one fly; synapse strengths are estimated from counts, transmitters are predictions.
- Learning happens only in the readout, not in the brain's own synapses.
- The fly's nerve cord and body are not in the data; the mapping to a car is invented.
- Fatigue and the choice of eye neurons are our additions, needed to make it work.
- Slower than real time on a laptop.
- Windows only (paths and launcher); the Node parts would run elsewhere, BeamNG wouldn't.

## Sources and license

- Dorkenwald et al. 2024, *Nature* – FlyWire whole-brain connectome
- Schlegel et al. 2024, *Nature* – cell types and annotations
- Shiu et al. 2024, *Nature* – "A Drosophila computational brain model reveals sensorimotor processing"
- Eckstein et al. 2024, *Cell* – neurotransmitter predictions
- FlyWire data: [codex.flywire.ai](https://codex.flywire.ai), licensed CC BY 4.0 – not included here, downloaded during setup

Code: [MIT License](LICENSE). BeamNG.drive is a product of BeamNG GmbH; this is an unofficial fan/school project.
