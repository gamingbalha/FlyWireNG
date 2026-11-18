# FlyWire connectome projects: what we learned

Notes from building **„Fliegenhirn hört Musik“** (a live, music-driven simulation of the whole fruit-fly brain; see `fly-music/`). Written so a next project with the FlyWire connectome and AI can start from here instead of rediscovering everything.

---

## 1. The data

### Where it comes from
- **Codex repo** (`github.com/murthylab/codex`) is the code for the Codex web app. **It does not contain the data.** The data is downloaded from Google Cloud Storage:
  `https://storage.googleapis.com/flywire-data/codex/data/fafb/783/<file>`
- Snapshot **783** (Oct 2023) is the public release. A direct download with `curl` is about 195 MB, and no account is needed.

| File | What's in it |
|---|---|
| `neurons.csv.gz` | 139,255 neurons, predicted neurotransmitter (`nt_type`) plus a score per transmitter (`ach_avg`, `gaba_avg`, `glut_avg`, `da_avg`, `ser_avg`, `oct_avg`) |
| `connections.csv.gz` | 3.87 M rows of `pre, post, neuropil, syn_count, nt_type`, **one row per neuron pair per brain region** |
| `classification.csv.gz` | flow / super_class / class / sub_class / side |
| `consolidated_cell_types.csv.gz` | `primary_type`, e.g. `JO-B`, `T4b`, `DNp01`, `pC1a` |
| `coordinates.csv.gz` | position `[x y z]` in nm. **238,910 rows for 139,255 neurons**, so take one per neuron. Every neuron has at least one. |
| `labels`, `cell_stats`, `nblast`, `connectivity_tags` | extras |
| `neuron_db.pickle.gz` (127 MB) | the Codex app's own index; not needed for analysis |

### Facts worth knowing
- **Brain only, no nerve cord.** flyproject.io shows 158k neurons because it includes the nerve cord, which uses different data.
- **The connections file is thresholded:** every neuron *pair* has **at least 5 synapses** (summed over regions). That gives 2,700,513 pairs and 34.2 M synapses. Individual rows can be smaller, because one pair can be split over several regions. Weaker connections, synapse positions and meshes come from Zenodo or the CAVE API.
- **You must sum rows per pair** to get the real connection strength.
- **19,658 neurons have no `nt_type`.** About half of them still have transmitter scores. By those scores **two thirds are inhibitory or modulatory**, so don't blindly default them to excitatory. The rest have no scores and, in this data, no outgoing connections.
- Transmitter counts: ACh 82,298 · GABA 16,017 · GLUT 19,605 · SER 1,021 · DA 584 · OCT 72 · none 19,658.
- **Hearing neurons:** 1,122 Johnston's-organ cells (`JO-*`). The sound-sensitive ones are **JO-A (94)** and **JO-B (299)**; JO-C and JO-E mostly sense wind and gravity. They enter in the AMMC, WED and SAD regions.
- **Cell types that exist** (useful for "functional groups"):
  - Escape: `DNp01` (giant fiber), `DNp02/04/06/11`, `LPLC2`, `LC4`
  - Courtship: `pC1a–e`, `pC2la`, `vpoEN`, `aSP-f*`, `aSP-g*`
  - Learning: Kenyon cells, `MBON`, `DAN`
  - Navigation: central complex (`CX`, e.g. `EPG`)
  - Some famous names are **missing** under those names (no `vPN1`, no `P1_*`). Search the type list before assuming a name exists.
- **The optic lobes dominate:** about 97k of 139k neurons are visual. Any whole-brain picture is mostly eyes.
- **Kenyon cells are packed very densely:** 164 cell bodies sit in one tiny spot, so additive glow turns it into a white blob unless the base brightness is low.
- Coordinates: FlyWire's y-axis points **down**, so flip it for a front view.

---

## 2. Simulating the brain: the big lessons

We used the leaky integrate-and-fire model from **Shiu et al. 2024 (Nature)**:
`v_rest −52 mV, threshold −45, τm 20 ms, τsyn 5 ms, refractory 2.2 ms, delay 1.8 ms, 0.275 mV per synapse`, with ACh excitatory and GABA/GLUT inhibitory.

### ⚠️ The model is close to a tipping point
This was by far the biggest issue. The connectome contains an **"everything on" state**: once it is reached, memory, navigation and smell circuits fire at 40–100 Hz forever, **even after the input stops**.

| Cause | What happened | Fix |
|---|---|---|
| Dopamine, serotonin and octopamine treated as fast excitatory synapses | 1.3 M spikes/s, still running after the music stopped (driven by Kenyon cells) | Give them **no fast synapses**; in real brains they act slowly |
| Unlabelled neurons defaulted to excitatory | Too much excitation overall | Use the **highest transmitter score** |
| Random background input for every neuron | Central brain saturated at 40–60 Hz | Dropped |
| Uniform depolarisation of +1.5 mV | Loud input tipped it **by chance** after 4–13 s | Use +0.5 mV instead (stable for 60 s on 3 seeds and 10 min of looping metal) |

**Takeaways:**
- **Always test "does it calm down after the input stops?"** That one test catches runaway.
- **Test for a long time and with several random seeds.** Tipping is random; 2-second tests passed while 30-second runs failed.
- **Bursty, real input behaves differently from constant test input.** Test with real recordings too.
- The model has **no adaptation or fatigue**. Anything that makes neurons more excitable everywhere is dangerous.
- KC→KC synapses were *not* the cause (only about 2,100 of them survive the ≥5 threshold).

### What music actually reaches
- Sound mainly activates **hearing**, then **escape** and **movement** (descending neurons).
- Courtship, memory, navigation and smell **stay silent**. That's an honest and interesting result in itself.
- A grouping caveat: the "Hören" group contains the stimulated JO neurons themselves, so it will always look strongest.

### Hearing and audio
- Flies hear roughly **100–400 Hz** with their antennae, so most of a song's energy is outside that range.
- "Translating" music into the fly's range works. Measure each band by its **total energy**, not the average per frequency bin, or wide bands get diluted.
- Loud songs give stronger input when translated. **Lo-fi gets weaker**, because it has almost nothing above about 2 kHz.
- "Sad" music doesn't make the fly sad. The model only reacts to bass, loudness and beats.

---

## 3. Performance (whole brain in a browser)

- A full sweep over all 139k neurons costs about 5 ns per neuron in JavaScript, roughly **1.4 s per simulated second** at dt = 0.5 ms. That's too slow.
- **Only update active neurons** (those not at rest): idle cost drops from 1.7 s to 15 ms, with identical results.
- **Sort the active list** now and then, so memory access stays in order and there are fewer cache misses.
- **Keep the hot loop small:** no method calls, no `this.x` inside it. One giant loop caused V8 to leave its optimised code ("exit from OSR'd inner loop").
- Anything that keeps *every* neuron active (like random background input) destroys this advantage: 9–11 s per simulated second.
- Result: real time (2,000 steps/s) on a Ryzen 7 laptop, about 0.45 s of compute per simulated second when hearing is at maximum.
- **Battery mode and other running tabs** slow it down noticeably. Benchmarks are only valid with nothing else running.
- WebGL2 point sprites draw 139k neurons easily. Compute the fade-out on the GPU from each neuron's "last spike time".

### Browser gotchas
- A **hidden tab pauses `requestAnimationFrame`**: anything driven from it (audio input, UI) freezes. Measurements in hidden tabs are worthless.
- Long synchronous work freezes the page, so run simulations in a **Web Worker**.
- Browsers block microphones in some contexts. Ask for permission **before** changing the audio setup, or a refusal leaves things broken.
- A `MediaElementSource` can only be created **once** per audio element.
- `file://` pages can't load data files, so you need a tiny local server. Python's built-in one is enough.
- **Windows trap:** Python's `ThreadingHTTPServer` with `SO_REUSEADDR` lets a second server bind the *same* port. Use `SO_EXCLUSIVEADDRUSE`.
- Set `display: block` on spans you size with width; inline spans ignore it. Animate bars with `transform: scaleX`, not `width`.

---

## 4. Workflow lessons (working with AI)

- **Brainstorm before building.** A short Q&A changed the project a lot: it surfaced the presentation context, the German UI, running offline, and the fact that flies hear music differently.
- **Write a design document, then a step-by-step plan,** and have a fresh reviewer read each one. The reviewer predicted the "nothing visibly changes" risk before any code existed.
- **Test-first (TDD) caught real bugs:** the Windows double-bind, the runaway after silence, the diluted bands, the denied-mic bug.
- **Measure before optimising.** The profiler pointed to the real cause; my first guess was wrong.
- **Have the AI keep a decision log ("rulings")** whenever it deviates from the plan, so you can see and overrule its calls.
- **A final review by a fresh AI** found a realistic live bug (a denied microphone silenced the song) that all the tests missed.
- **Keep a separate offline analysis tool** (`tune.html`) to tune with real songs faster than real time and reproducibly, instead of playing music live for each test.
- **Honesty rules up front** (no per-song tweaks, no fake animations, mood is labelled as an interpretation) made later decisions easy.
- Things an AI **can't check for you**: double-clicking a launcher, real microphones, Wi-Fi off, long *visible* runs. Do those yourself.

---

## 5. Ideas for a next project with AI

- **Train a small model on the simulation**, e.g. predict which brain regions light up from audio features, or classify songs from brain activity alone.
- **Let an LLM explain live activity.** Feed it the active cell types and regions and have it narrate in simple German. Keep the "interpretation, not feelings" framing.
- **Other senses:** vision (`LPLC2`/`LC4` looming → escape), smell (olfactory receptor neurons → antennal lobe), taste (gustatory neurons → feeding). These pathways are well described in the papers.
- **Use the data with Python:** `pandas` + `networkx` / `scipy.sparse` for graph analysis (shortest paths from hearing to escape, hub neurons, motifs).
- **Brian2** (Python) is the reference simulator Shiu et al. used. It's slower but easier to experiment with than custom JavaScript.
- **Get more data:** synapse positions and meshes from FlyWire's Zenodo releases or the CAVE API (needs an account). The nerve cord comes from the BANC/MANC datasets.

### Checklist for any new simulation
1. Load data → check counts against known numbers (139,255 neurons; 2,700,513 pairs).
2. Decide the transmitter signs (use scores for unlabelled neurons; give modulators no fast synapses).
3. Test: silence stays silent → input spreads → **activity stops after input stops** → long runs on several seeds.
4. Only then tune parameters, globally, with real input.
5. Profile before optimising.

---

## Key sources
- Dorkenwald et al. 2024, *Nature*: FlyWire whole-brain connectome
- Schlegel et al. 2024, *Nature*: cell types and annotations
- Shiu et al. 2024, *Nature*: "A Drosophila computational brain model reveals sensorimotor processing" (the LIF model used here)
- Eckstein et al. 2024, *Cell*: neurotransmitter predictions
- Codex: `codex.flywire.ai` · data: `storage.googleapis.com/flywire-data/codex/data/fafb/783/`
