# Ride Comfort & Motion-Sickness Metrics

Working measurement specification combining [ISO 2631-1](https://www.iso.org/standard/7612.html) and the [Sensor Logger dump audit](../experiments/sensor-logger.md).

## Frequency Bands

| Band | Physical / Human Phenomenon | Primary Source | Standard / Weighting |
|---|---|---|---|
| **0.1–0.5 Hz** *(peak ~0.16–0.2 Hz)* | Slow sway, surging, vestibular motion sickness | Driver inputs (braking/accel/steering), soft heave/pitch | ISO 2631-1 **`Wf`** / MSDV *(proxy on phone)* |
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
- **MSDV proxy (m/s¹·⁵):** Low-frequency horizontal weighted integral. *Caveat: ISO MSDV predicts population-average sickness over long exposures (tens of minutes to hours), not an instant individual verdict.*
- **Crest factor:** Peak / RMS ratio (distinguishes jarring jolts from steady rumble).
- **Deceleration smoothness:** Distribution vs. ~0.1–0.2 g comfort target + final-stop lurch jerk.

## Acoustic Measurement Caveats

- Phone `Microphone.csv` logs **`dBFS`** (uncalibrated relative digital level), **not `dBA`**.
- Phone mics roll off low bass rumble and vary by device—always keep the same phone + fixed mount position for repeatable before/after comparisons.
- Log alongside GPS speed (and ideally 1/3-octave spectra from `Microphone.mp4` if verified intact) on identical road stretches.
- **Never count missing `dBFS` rows as silence** (e.g., Nov 19 dump has a 23.9-minute gap).
