# Ride Comfort & Motion-Sickness Metrics

Working measurement specification combining [ISO 2631-1](https://www.iso.org/standard/7612.html) and the [Sensor Logger dump audit](../experiments/sensor-logger.md).

## Motion sickness requirements

**Research track within the [ride comfort product](../product.md).** The passenger validation question is whether the live meter gives useful warning before a passenger starts feeling queasy. Chassis scores describe possible contributors. A higher chassis score alone cannot establish lower sickness risk. The v96 release implements descriptive tools. Warning validation remains research.

### P0 — Passenger evidence and replay

**Local usefulness gate (A/B).** Ship new questions only with working offline insights on the recording device. No account, upload, data handoff or second device required. Start with rated vs unrated journey counts and a personal timeline. Show within-person comparisons of preceding motion, routes or profile warnings only with relevant controls, denominators and uncertainty. Explain insufficient evidence and avoid causal claims. Test offline after restart with no network and no timed reports.

**Recall after stopping.** Never require touching a mounted phone during a drive. Offer an optional post-trip time slider synchronized with the local route. Permit elapsed time alone, an approximate interval, pre-existing symptoms or unknown. Hide calculated scores until answered or skipped. Preserve source and timing uncertainty. Never invent an exact onset from a range. A second-device remote is deferred.

1. **MS-1 · Establish the baseline first.** Replay existing local journeys with [LiveMeter](../../pwa/dsp.js) and the recorded profile. Inventory usable journeys, explicit Fine responses, symptom ratings, timed reports, missing labels and gaps. Preserve unknown configuration as unknown. Compare replay with stored Q and buildup at shared timestamps. Report discrepancies and usable coverage before tuning. Keep raw records local.
2. **MS-2 · Capture onset with minimal extra work.** Keep the three subjective HUD buttons and Fine / Queasy / Puked review choices. Before showing scores, offer an optional baseline symptom check at departure and ask after arrival whether symptoms were new or worsened, and roughly when. Allow unknown onset. Record passenger vs observer, seat and view/activity (looking ahead, screen, other or unknown). Keep dizziness and discomfort separate from nausea. Save locally, round-trip through export/import and preserve older records with missing fields. A skipped question or absent tap never means Fine.
3. **MS-3 · Evaluate warning quality.** Use the first reported new queasiness per passenger-journey as the primary event. Separate pre-existing symptoms, retrospective estimates and untimed ratings. A tap records report time and may lag onset. Use only prior data for warning tests. Keep the existing 30 s and 120 s summaries as descriptive context. Untimed ratings support journey comparisons only.
4. **MS-4 · Test before changing the live model.** Freeze model version, profile, warning threshold, repeated-alert suppression and lead window before evaluation. Start with a proposed 2-minute lookback before timed reports. Compare time alone, current Q and buildup, then add vertical Wf dose as a separate candidate alongside horizontal motion. Include stop-start and bends in exposure replay, even when chassis analysis excludes them. Flag gaps and never count missing time as recovery.

**Acceptance.** Synthetic fixtures cover Fine, skipped, already symptomatic, delayed tap, repeated taps, unknown onset, gaps and a future spike that must not change an earlier warning. Report counts, fraction of timed events warned, median warning lead, false alerts per explicitly Fine passenger-hour and uncertainty by journey. Hold out complete trips and, when possible, passengers. Compare at equal false-alert burden. With no usable positive events or controls, report insufficient evidence. Keep the existing meter experimental until improvement repeats on held-out rides. Q thresholds and buildup percentages are model settings, with no established individual probability interpretation.

### Historical chassis corrections (v95 to v96)

The original CH-3 weight freeze applied to v96 only. [Standard scoring from v98](#standard-scoring-and-experimental-mode-v98) supersedes it.

| ID | Before at v95 | Proposed change and acceptance test |
|---|---|---|
| CH-1 | Ride Isolation combines separate 2–4, 4–8 and 10–20 Hz summaries. | Integrate contiguous half-open bins per window, then take the median for steady cruise. Declare usable bandwidth and compare like bandwidths only. Test a 9 Hz tone, boundary tones and alternating bands. Apply consistently to Garage, regimes and Compare. Version fingerprints and recompute from raw data where available. Flag legacy summaries that cannot recover missing energy. |
| CH-2 | Ten samples per second count toward 40 turns. Tilt rate includes pitch and roll. | Use **Cornering** in compact views and explain combined tilt activity in details. Preserve the score formula for this preview. Group contiguous qualifying samples into distinct manoeuvres, split on direction reversal, document gap handling and require valid speed for speed-gated comparisons. Test one four-second bend as one event, two separated bends as two, and missing speed as unknown. Keep sample counts separate. Remove the fixed turn target and percent from evidence reporting, including overall readiness. Show candidate manoeuvres, contributing journeys and sensitivity to omitting a journey. Investigate coverage by direction and severity before claiming stability. |
| CH-3 | Overall Chassis Comfort uses 40/30/30 and renormalizes available components. | Keep v95 weights and separate stationary NVH. Show moving component coverage separately from repeatability. Keep incomplete scores provisional without a class. Flag single-journey evidence even at 3/3. Suppress class/ranking comparisons across differing components, speed regimes or steady vs fallback windows. Test missing components and complete-score parity. |

**C — Sickness spectra (research).** Alongside the broadband repair, compare vertical and gravity-projected horizontal vector energy separately over [0.1,0.2), [0.2,0.3) and [0.3,0.5) Hz using longer windows. Exclude gaps. Preserve timestamps for later symptom alignment. Never infer lateral direction or sickness from spectral power alone. See the [offline preview](../experiments/pwa-capture.md#v95-offline-preview).

### v96 release

**Historical release requirements.** CH-1 through CH-3 shipped together with the offline tools below. Keep the live meter, profiles and v95 moving weights unchanged. Mark Cornering experimental everywhere, including Compare and generated verdicts. Remove claims of measured flatness, driver independence and physiological Q thresholds. Replace low-speed event counts with accurate sample or duration labels. Keep the 40 Hz comparison ceiling explicit (19.2 Hz). Separate legacy fingerprints when replay is unavailable.

**Release checks.** Run the two formerly pending synthetic tests in [the PWA suite](../../tests/test_pwa_modules.mjs). Add boundary, alternating-band, turn segmentation, missing-speed, partial-card and legacy-cache cases. Replay the [baseline cohorts](../experiments/pwa-capture.md#v95-offline-preview) under identical settings and explain deviations. Verify offline upgrade and bump the service worker version. Keep experimental grouping parameters adjustable. Do not substitute a new arbitrary readiness threshold.

**Offline insights.** After saving, offer optional passenger recall before scores. Capture prior symptoms retrospectively, an approximate onset or a range. Lab describes the latest 40 non-sample journeys and replays selected recorded Q using each preset. Stop replay before the earliest recalled bound or first Queasy tap when no recalled time exists. Show 50% model crossings only as a comparison marker. No personal warning performance claims. No departure prompt, automatic retuning or new damping, pedal or roll scores.

**Vibration analysis.** Review, Lab and Compare compute Hann-window spectra on demand. Inspect short vertical impacts (1 s), vertical or horizontal ride motion (4 s) and slow motion (64 s). Use a shared logarithmic density scale and show gaps. Compare uses the shared 40 Hz grid. Match sections by location, direction and speed, then index time-based spectra by distance along A. Short sections and overlapping windows can share inputs outside a match. Review synchronizes the slider with playback and the map. ZIP feedback follows the Marks & feedback setting.

### Field pilot and next decisions

- **Working pilot.** Collect 20–30 ordinary passenger journeys, including symptom-free rides. Repeat one loop on five days with consistent mount, direction, speed range, load and tyre pressure. Keep reports voluntary, passenger-operated and independent of the displayed result. Never seek to provoke symptoms. These counts test feasibility, not statistical sufficiency.
- **P1.** Check Wf response against reference signals and longer windows. Compare matched road stretches across repeated drives. Report between-drive variation before interpreting car differences. Test Wk/Wd vibration proxies and impact VDV against discomfort separately from nausea.
- **P2.** Compare mount and seat measurements, then consider personalization when repeated labels support it. Defer acoustic calibration unless it helps answer a passenger question.
- **Research.** [TU Delft controlled motion data](https://research.tudelft.nl/en/datasets/amplitude-and-temporal-dynamics-of-motion-sickness-dataset/) can inform symptom timing experiments. [Passenger field study](https://pubmed.ncbi.nlm.nih.gov/10629944/) motivates capturing forward view and susceptibility. Validate separately on local trips.

## Frequency Bands

| Band | Physical / Human Phenomenon | Primary Source | Standard / Weighting |
|---|---|---|---|
| **0.1–0.5 Hz** *(peak ~0.16–0.2 Hz)* | Slow sway, surging, vestibular motion sickness | Driver inputs (braking/accel/steering), soft heave/pitch | Vertical **`Wf`** / MSDV proxy only. Horizontal motion is exploratory |
| **0.2–0.8 Hz** | Floaty vertical bounce + lateral body roll | Under-damped suspension, tall MPV CoG | Low-speed damping target |
| **1.0–2.0 Hz** *(1.0–1.5 Hz comfort)* | Body motion / float (matches walking rhythm) | Sprung mass natural frequency (1.5–2.0 Hz = sport; >2.0 Hz = harsh/race) | Vertical ride tuning |
| **4.0–8.0 Hz** | Human torso & internal organ resonance (fatigue) | Rough roads, sharp bumps transmitted through chassis | ISO 2631-1 **`Wk`** *(proxy on phone)* |
| **10–20 Hz** | Wheel-hop, expansion joints, tire/suspension harshness | Unsprung mass & tyre carcass | High-speed damping / tyres |
| **20–45 Hz** | Coarse road texture, buzz | Asphalt macro-texture, panel vibration | Bushings, mounts, tyres *(below ~50 Hz Nyquist at 100 Hz IMU)* |

## Live Meter vs. Offline Analysis Architecture

### 1. Live Nausea-o-Meter — Streaming Time-Domain Filters
Do **not** use raw FFTs for the live needle: resolving a **0.2 Hz** wave (5-second cycle) cleanly in an FFT requires **10–25 s** of history (2–5 full cycles), creating excessive lag and window-edge artifacts.

Instead, run **streaming IIR filters** sample-by-sample at ~100 Hz (e.g., Butterworth band-pass or ISO 2631 `Wf` / `Wd` / `Wk` approximations) feeding **two exponential moving averages (EMAs)**:
- **Fast reactive channel (`τ₁`, e.g. ~1–3 s):** Captures abrupt **jerk** (m/s³), braking lurch (including final 1–2 s before stop), and sudden steering/surge spikes.
- **Slow rolling channel (`τ₂`, e.g. ~30–120 s):** Accumulates sustained low-frequency (`0.1–0.5 Hz`) sway/surge exposure (MSDV-style dose proxy).

### 2. Offline / Post-Segment Diagnostics — FFT / Welch PSD
Use FFT / Welch power spectral density after a drive or per OneMap segment to compare:
- Before/after tyre, coilover click, pressure, or regen changes
- Relative energy split across `0.1–0.5 Hz`, `1–2 Hz`, `4–8 Hz`, `10–20 Hz`, and `20–45 Hz`
- Settle time / damping decay after isolated humps or bumps

## Calibratable Parameter Profile

What the science fixes vs. what stays tunable:
- **Established defaults:** Frequency bands (`0.1–0.5 Hz`, `1–2 Hz`, `4–8 Hz`, `10–20 Hz`), jerk as rate of change of acceleration (`m/s³`), VDV 4th-power emphasis on sharp bumps.
- **Must stay calibratable:** Individual sensitivity (driver vs. adult passenger vs. toddler), `τ₁` / `τ₂` EMA time constants, longitudinal vs. lateral vs. vertical weights, and jerk penalty scaling.
- **Validation requirement:** Tune initially by replaying Nov/Dec dumps visually, then calibrate against timestamped passenger comfort/nausea ratings.

## Key Scalar Metrics

- **Jerk (m/s³):** P50, P95, max, sustained high-jerk window duration, spike count per km.
- **Frequency-weighted RMS acceleration (m/s²):** Proxy for overall ride comfort (`Wk` vertical, `Wd` horizontal).
- **VDV (Vibration Dose Value, m/s¹·⁷⁵):** 4th-power integral highlighting sharp impacts/humps.
- **Vertical MSDV proxy (m/s¹·⁵):** Square root of the time integral of squared Wf-weighted vertical acceleration. Track horizontal sway and surge separately as experimental predictors. Neither provides an individual sickness probability.
- **Crest factor:** Peak / RMS ratio (distinguishes jarring jolts from steady rumble).
- **Deceleration smoothness:** Distribution vs. ~0.1–0.2 g comfort target + final-stop lurch jerk.

## Acoustic Measurement Caveats

- Phone `Microphone.csv` logs **`dBFS`** (uncalibrated relative digital level), **not `dBA`**.
- Phone mics roll off low bass rumble and vary by device—always keep the same phone + fixed mount position for repeatable before/after comparisons.
- Log alongside GPS speed (and ideally 1/3-octave spectra from `Microphone.mp4` if verified intact) on identical road stretches.
- **Never count missing `dBFS` rows as silence** (e.g., Nov 19 dump has a 23.9-minute gap).

### Longitudinal Smoothness pilot [working]

Keep launch, sustained acceleration, braking approach and final stop separate. Report event counts and physical units offline. Preserve hard acceleration in exposure and identify deliberate tests separately from routine driving. Never infer pedal input. Require rigid mounting, verified stream semantics, independent forward-axis checks on held-out straight sections, and robustness to timing and filter choices. Suppress unsupported results. Compare repeated same-route runs at similar speeds and collect optional post-ride passenger impressions locally before proposing any score or weight.

### Standard scoring and Experimental mode (v98)

All installations use 40% Body Composure, 35% Cornering and 25% Ride Refinement (formerly Ride Isolation). Rescale over available metrics. These are product preferences pending validation against passenger reports.

Settings → Experimental mode is a local opt-in reserved for Longitudinal Smoothness. The pilot remains offline. Switching modes must preserve scores, labels, recordings and archives. Verify both modes across offline reloads.
