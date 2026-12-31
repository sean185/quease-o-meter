# Sensor Logger Dumps, Features & Segment Plan

Audited directly from local ZIPs under `dumps/` (Samsung `SM-S938B`, ~25–26 min each). Raw coordinates, audio, and device IDs are intentionally omitted.

## Dump Inventory & Coverage Audit

| Stream | Columns | Nov 19 (`2026-11-19_02-50-18.zip`, `v1.69`) | Dec 18 (`2026-12-18_08-05-10.zip`, `v1.72`) |
|---|---|---|---|
| `Accelerometer.csv` (linear) | `x, y, z` | 155,549 rows · ~100 Hz · max gap 0.036 s | 152,416 rows · ~100 Hz · max gap 0.031 s |
| `Gravity.csv` | `x, y, z` | 155,595 rows · ~100 Hz · max gap 0.041 s | 152,447 rows · ~100 Hz · max gap 0.043 s |
| `Orientation.csv` | `qx, qy, qz, qw, roll, pitch, yaw` | 155,593 rows · ~100 Hz · max gap 0.041 s | 152,445 rows · ~100 Hz · max gap 0.043 s |
| `Compass.csv` | `magneticBearing` | *absent* | 152,482 rows · ~100 Hz · max gap 0.010 s |
| `Gyroscope.csv` | `x, y, z` | 92,145 rows · ~59 Hz · max gap 0.038 s | 90,176 rows · ~59 Hz · max gap 0.039 s |
| `TotalAcceleration.csv` | `x, y, z` | 92,124 rows · ~59 Hz · max gap 0.019 s | 90,158 rows · ~59 Hz · max gap 0.020 s |
| `AccelerometerUncalibrated.csv` / `GyroscopeUncalibrated.csv` | `x, y, z` | ~92.1k rows · ~59 Hz | ~90.2k rows · ~59 Hz |
| `Location.csv` | `lat, lon, alt, speed, bearing, accuracies` | 996 rows · ~1 Hz · max gap **14.258 s** | 977 rows · ~1 Hz · max gap **10.601 s** |
| `Microphone.csv` | `dBFS` | 1,047 rows · ~8.6 Hz · max gap **1,435.046 s** *(~23.9 min)* | 15,187 rows · ~10 Hz · max gap **0.182 s** |
| `Microphone.mp4` | compressed audio | ~6.27 MB *(not yet inspected)* | ~6.15 MB *(not yet inspected)* |
| `Annotation.csv` | — | Empty (0 bytes) | Empty (0 bytes) |

| `2026-12-19_10-22-36.zip` *(passengers onboard)* | 62,646 (~100 Hz) | 478 (~1 Hz, max gap 9.74 s) | 6,238 (~10 Hz, max gap 0.14 s) | **MP4 intact (626.3 s, 16 kHz AAC)** | **32.3%** speech/sound; **67.9% calm** proxy (`P50 jerk 0.47 m/s³`, 0 jam-brakes) |

### 3-Trip Comparison Snapshot (`dBFS(A)` Speech-Masked Steady Cabin Noise)

| Trip | Speech/Sound % | Calm Proxy % | P50 Jerk (m/s³) | Idle Floor | 20–40 km/h | 40–60 km/h |
|---|---:|---:|---:|---:|---:|---:|
| **Dec 19 (Family)** | **32.3%** | **67.9%** | **0.473** | −51.30 | −41.45 | −38.54 |
| **Nov 19 (Solo Night)** | 3.1% | 54.5% | 0.912 | −51.52 | −41.09 | −37.00 |
| **Dec 18 (Solo AM)** | 5.2% | 35.3% | 0.915 | −49.62 | −39.66 | −35.25 |

- Speech/sound detector validated cleanly on the blind family test: **6×–10×** higher speech/sound activity with family onboard vs. solo drives, while keeping the steady-noise curve monotonic.
- **LTA Sep 2026 infrastructure match (`infra-match`):** Pure-Python SVY21→WGS84 (`EPSG:3414`) matched **3,779 humps**, **651 strips**, and **45,098 signal aspects** cleanly in memory:
  - Dec 19 `01:39` (`3.59 m/s² @ 27.0 km/h`) → **`road_hump` (`d = 4.5 m`)**; 3/4 stops → `signalised_junction` (`4.5–6.5 m`).
  - Dec 18 `21:02` (`3.01 m/s² @ 39.5 km/h`) → **`road_hump` (`d = 4.0 m`)**; 5/7 stops → `signalised_junction` (`6.9–35.9 m`).
  - Nov 19 `06:00` (`2.76 m/s² @ 97.3 km/h`) → **`unmapped_bump`** (highway joint/dip); 3/6 stops → `signalised_junction` (`4.5–7.3 m`).
- **Auto-discovered recurring segments (`segments`):** Found **9 shared corridors** across the 3 trips — led by **`SEG-07` (~900 m, `N = 3/3` trips → `route_detected_early_trend` unlocked)**.
- **Vibration FFT repeatability (`vib-bands`, `urban_20_55`):** `tyre_harsh_10_20Hz` median RMS **`0.1340–0.1372 m/s²` (2.4% spread)** and `body_float_1_2Hz` **`0.1434–0.1511 m/s²` (5.2% spread)** across all 3 trips.
- Interactive full-1-Hz local dashboard generator: [../../src/queaseometer/studio.py](../../src/queaseometer/studio.py) → writes gitignored `reports/queaseometer_studio.html`.
- Nov 19 ZIP matches the original repo's archived copy byte-for-byte (SHA-256).

### Earlier Prototype Benchmark Summary

| Recording | Duration | Median GPS Speed | P95 Accel | P95 Jerk |
|---|---:|---:|---:|---:|
| 18 Nov 15:57 test | 6.81 s | 0.86 km/h | 0.86 m/s² | unavailable |
| 19 Nov 02:17 drive candidate | 332.46 s | 12.78 km/h | 1.08 m/s² | 3.16 m/s³ |
| 19 Nov 02:50 drive candidate | 1,556.53 s | 34.97 km/h | 1.29 m/s² | 3.11 m/s³ |

Saved highlights in `19 Nov 02:50`: `01:08–01:18` sustained higher jerk vs. `06:10–06:36` lower jerk while moving; `01:22–01:50` flagged louder (limited sound baseline).

## Extractable Feature Catalog

1. **Motion sickness & smoothness:** `0.1–0.5 Hz` band-pass sway/surge energy, MSDV proxy, jerk (`P50`/`P95`/max, spike count/km), braking decel distribution (vs. ~0.1–0.2 g), final-stop lurch (last 1–2 s before `speed → 0`), stop-and-go cycle count.
2. **Ride comfort & suspension:** Offline FFT/PSD across `1–2 Hz` (float), `4–8 Hz` (torso resonance), `10–20 Hz` (wheel-hop/harshness), `20–45 Hz` (texture/buzz); VDV proxy; crest factor; post-bump settle time; ISO 2631-1–style `Wk`/`Wd` weighted RMS *(proxies only)*.
3. **Body motion, roll & pitch:** Roll/pitch angles and rates *(requires fixed mount confirmation)*; gravity-aligned vertical vs. horizontal split via `Gravity.csv` (mount-agnostic); cornering load & yaw rate vs. GPS speed.
4. **Cabin acoustics:** `dBFS` bucketed by GPS speed band *(same phone + fixed mount only; Dec 18 continuous, Nov 19 gapped)*; optional 1/3-octave spectra, spectral centroid, and tonal hum if `Microphone.mp4` is decoded.
5. **Context & quality gating:** Speed/heading bucketing (`bearing` + Dec 18 `Compass.magneticBearing`), mount-slip/handling detection (`Gravity` step change, `Orientation` jump, `Uncalibrated` divergence), GPS/mic gap masking.

## OneMap Segments & LTA DataMall Context Plan

- **OneMap Strava-style segments:** Snap drives onto reusable Singapore road polylines using **velocity-based interpolation** between 1 Hz GPS fixes (aided by heading/compass) to bridge 10–14 s gaps cleanly. Enables personal-best smoothness gamification, before/after setup comparisons, and cross-vehicle benchmarking.
- **LTA DataMall context layers:**
  - Mapped **humps**, **speed-regulating strips**, and **road sections** → attribute jolts to known infrastructure.
  - **Approved roadworks** → match by road & date, then corroborate location.
  - **Incidents / congestion** → check separately as confounding context.
  - **Signal fixtures** → locate junctions (note: cannot tell light color during a pass).

## Recommended Next Experiment

1. Build a minimal replay script in `src/` that reads a Sensor Logger ZIP and streams it through the calibratable **IIR filter + dual-EMA** nausea-o-meter (comparing Nov 19 and Dec 18 on the same version).
2. Inspect whether `Microphone.mp4` in both dumps is continuous audio (especially for Nov 19's `dBFS` gap).
3. Define 1 repeatable Singapore road loop (steady stretch, signalised junction, turn, known uneven section), recording direction, lane, mount, tyre pressure, load, and ventilation.
4. Collect **timestamped passenger ratings** (via `Annotation.csv` or quick voice/button markers) to validate which signals and windows actually match discomfort.

## Tyre Pressure A/B Snapshot — 250 kPa vs. 260 kPa Cold (`2026-12-29`, `working`)

- **Split (SGT, UTC+8):** `13` dumps before `2026-12-25 12:30 SGT` (`250 kPa` cold baseline, Nov 19–Dec 23) vs. `5` dumps after (`260 kPa` cold, Dec 25–26). All `18/18` passed `detect_handling` with `0` flagged handling events.
- **Urban `20–55 km/h` Welch PSD median band RMS (unweighted / window-weighted):**
  - `tyre_harsh_10_20Hz`: `0.1271 → 0.1450 m/s²` (**`+14.1%`**, window-weighted `+15.3%`, Mann-Whitney `p ≈ 0.038`).
  - `torso_res_4_8Hz`: `0.0998 → 0.1084 m/s²` (**`+8.6%`**, window-weighted `+8.9%`, Mann-Whitney `p ≈ 0.021`).
  - `texture_20_45Hz`: `0.3007 → 0.3173 m/s²` (`+5.5%`, `p ≈ 0.49`).
  - `body_float_1_2Hz`: `0.1471 → 0.1446 m/s²` (`−1.7%`, `p ≈ 0.88`).
- **Highway `≥70 km/h` (`n=8` vs. `n=3`, small sample):** Vertical RMS `0.6129 → 0.7194 m/s²` (`+17.4%`, `p ≈ 0.053`); `torso_res_4_8Hz` `+17.2%` (`p ≈ 0.13`); `texture_20_45Hz` `+13.9%` (`p ≈ 0.18`).
- **Shared-corridor check (`94` matched 60 m SVY21 cells, `|Δspeed| ≤ 15 km/h`, avg `39.3 vs. 39.7 km/h`):** Median vertical RMS **`+6.54%`** and vertical P95 **`+6.06%`** (`57.4%` of cells higher at `260 kPa`).
- **Stopped control floor:** Unchanged (`tyre_harsh_10_20Hz` `0.0103 → 0.0106`, `p ≈ 1.0`).
- **Day-cluster caveat (do not overclaim):** `250 kPa` Nov 19–Dec 20 (`0.1351`) vs. Dec 21–23 (`0.1203`), and `260 kPa` Dec 25 (`0.1544`, `n=3`) vs. Dec 26 (`0.1310`, `n=2`). Inter-day/route/mount/load spread (~`±0.015 m/s²` in `10–20 Hz`) is comparable to the pressure delta; `260 kPa` `n=5` is still small and unmatched for load/ambient temp.
- **Measurement limits:** Phone-derived gravity-aligned vertical acceleration is a proxy (not seat/floor ISO 2631-1); `dBFS` slope was uncalibrated and inconclusive (`1.35 → 1.27 dBFS/10 km/h`, `p ≈ 0.84`).

> For browser/PWA live-capture audits (`queaseometer_*.zip`, Generic Sensor quantization, cross-car fingerprints, and multi-drive field findings), see [pwa-capture.md](pwa-capture.md).

## Native subset of v95 offline preview

**Verified replay, working interpretation.** Of 18 native M6 recordings, 12 passed the v95 mount screen. Applying the proposed contiguous per-window vibration calculation changed pooled Ride Isolation from 72 to 70. Grouping 371 qualifying ticks gave 37 candidate bends over nine journeys. See the [methods and PWA comparison](pwa-capture.md#v95-offline-preview). Keep capture types separate. No passenger outcome validation was possible.

**[Working]** See the [paired PWA driver-feedback replay](pwa-capture.md#driver-feedback-replay--sealion-7-and-m6-circuit) for the acceleration, stop, disturbance and U-turn checks. No native recordings entered this paired test.

**[Verified] v96 release check.** Native replay reproduced the offline preview for the 12 eligible M6 rides at 40 Hz (70 isolation, 52 experimental cornering, 76 composure, 66 overall and 37 candidate bends).

**[working]** The [longitudinal pilot](pwa-capture.md#longitudinal-smoothness-replay) used PWA streams only. Native stream equivalence and timing remain unverified. Keep native results separate.
