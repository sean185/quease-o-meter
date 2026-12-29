# Methodology & Honest Caveats

User-facing and engineering guide explaining **what Quease-o-meter measures**, **what it cannot claim**, and **which approaches we deliberately dropped** when real data showed they weren't reliable.

## 1. Cabin Noise (`dBFS(A)` vs. `dBA`)

- **Aggregate label only:** A single phone microphone hears tyre roar, road surface boom, wind rush, A/C fan noise, rain, and speech mixed together. Headline noise is reported as **steady cabin noise** — never isolated "road noise" alone.
- **No fake `dBA`:** Applying IEC 61672 A-weighting to `Microphone.mp4` yields **`dBFS(A)`** (relative digital level shaped to human hearing), **not** true `dBA` (`dB SPL(A)`). True `dBA` requires an external calibration offset (`--cal-offset K`) measured against an SPL meter or a calibrated measurement mic.
- **Pre-drive EV quietness is a sanity check, not a `dBA` anchor:** Stopped EV cabin floor shifts by ~2–3 dB even between two drives in the same car (and 5–15 dB across fan speeds, carparks, or rain). Anchoring to idle would distort highway comparisons.
- **Speech/sound masking is heuristic:** Bursty sounds and speech are excluded from steady-road medians using **band ratio (`320–3400 Hz − 30–320 Hz`) + sub-second modulation (`std dev` across 8 frames/s)**. Continuous music/radio or steady loud A/C can still slip through.
- **Gaps ≠ silence:** Missing `Microphone.csv` rows are never filled with zeros. Both Nov 19 and Dec 18 dumps contain intact full-length `Microphone.mp4` AAC 16 kHz tracks, which our analyzer decodes directly (downsampled to 8 kHz mono, covering up to 4 kHz).
- **Phone mic limits:** Smartphone MEMS mics roll off deep bass (< 60–80 Hz) and may apply AGC/noise suppression. Compare `dBFS(A)` **only** across runs with the same phone, fixed mount, and similar A/C fan speed.

## 2. Motion, Events & Live Nausea-o-Meter Proxy

- **Gravity-aligned, yaw-agnostic:** Using `Gravity.csv`, we separate **vertical** (bumps/humps) from **horizontal** (braking/accel/cornering magnitude) *without* guessing which way the phone faces. With straight-line GPS `dv/dt` (and a small `±2 s` lag search), [heading.py](../src/queaseometer/heading.py) automatically solves the phone's yaw angle to split **longitudinal (braking/accel)** from **lateral (cornering/sway)** — verified across all 3 dumps (`auto_aligned`, `r = 0.45–0.58`, yaw `−2.4°` to `−9.3°`).
- **App "For best results" guidance:** Recommend **flat, screen-up, top pointing forward on a rigid, unmoving surface** (avoid wobbly vent clips or soft cushions). It is *not* brittle — auto-alignment handles slight yaw/tilt offsets — but flat + forward gives instant accuracy from second 0 (including GPS-poor carparks) and the cleanest `10–45 Hz` tyre-vibration readings.
- **GPS `dv/dt` spikes are cross-checked against the IMU:** Pure GPS speed derivatives produce impossible phantom events (e.g., `±8.02 m/s²` / `±0.82 g` at `01:08–01:11` on Dec 18 during dropout/re-acquisition). Any GPS event where horizontal IMU disagrees (`imu_peak < 0.45 × |a_lon|` or `|a_lon| > 12 m/s²`) is rejected and listed separately for audit.
- **Streaming filters, not FFTs, for live nausea:** Resolving `0.2 Hz` (5 s cycle) in an FFT requires 10–25 s windows. The live replay uses **2nd-order Butterworth IIR filters + dual EMAs** (`τ₁ = 2 s` fast jerk/lurch; `τ₂ = 45 s` slow `0.1–0.5 Hz` sway).
- **Nausea score is an uncalibrated proxy:** The `0–100` replay score is for relative tuning and self-comparison — **not** a medically validated nausea prediction. `Annotation.csv` is still empty; timestamped passenger ratings are needed to calibrate weights and thresholds.

## 3. What We Dropped (Didn't Work on Real Data)

| Dropped Feature | Why We Removed It |
|---|---|
| **Spectral-flatness `tonal_candidate` detector** | Car cabin road noise rolls off steeply from 320 Hz to 3.4 kHz (pink/brown spectrum), causing raw flatness to fall to `~0.004–0.05` and falsely flag 89–96% of every drive as "tonal". |
| **Unchecked GPS `dv/dt` jam-brake/hard-accel list** | Flagged impossible `±0.82 g` dropout glitches as real driving events. Replaced with IMU cross-check + separate `rejected_gps_glitches` audit list. |
| **Pre-drive EV idle as a `dBA` anchor** | Stopped floor varies too much with A/C, carpark echo, and external traffic (already shifted ~2–3 dB across just two drives). Kept only as a trip sanity check (`idle_floor_dbfs_a`). |
