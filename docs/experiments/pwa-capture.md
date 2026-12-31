# PWA Live-Capture Experiments & Field Audits

Audited directly from local-first PWA ZIP exports (`pwa/`, `queaseometer_*.zip`) captured on `SM-S938B` Android Chrome and external tester devices. Raw GPS coordinates, audio, and personal identifiers are intentionally omitted.

For native Sensor Logger (`~100 Hz`) dump audits and tyre-pressure A/B baselines, see [sensor-logger.md](sensor-logger.md).

## PWA Live-Capture Validation & Stationary Noise-Floor Audit (`2026-12-29`, `verified`)

Audited two full-length real drives captured directly on `SM-S938B` Android Chrome via `pwa/` (`queaseometer_2026-12-29_15-11-36.zip`, `17:08`, `60,722` rows; `queaseometer_2026-12-29_14-46-26.zip`, `25:06`, `75,838` rows; both `59.9 Hz` Generic Sensor):

- **Stationary traffic-light diagnosis (`speed < 1.5 km/h` for `≥ 12 s` straight):**
  - `fast_score` drops cleanly to `0.5–0.9` (P50), but `slow_score` (`45 s` EMA) remains `26.9–29.8` (P50) from the braking wave preceding the stop, holding stationary QScore at `13.1–14.3` (native Dec 19 comparison: `slow_score 19.8`, `QScore 10.2`).
  - **Chrome Generic Sensor quantization (`0.1000 m/s²` step):** Android Chrome rounds `LinearAccelerationSensor` to `0.1 m/s²` (`70.7–80.3%` exact consecutive duplicate rows vs. `0.0001 m/s²` and `0.0%` duplicates on native Sensor Logger). This elevates deep-stop `|a|` P95 (`0.33–0.45 m/s²` vs. `0.23 m/s²` native) and inflates overall `Rough %`.
- **Mitigation:** Added an 8-second Stationary Sensor Calibration panel in `pwa/` to measure per-device/browser quantization step, stationary `|a_h|` P50/P90 floor, idle mic `dBFS`, and optional `noise_deadband_ms2` subtraction.

## Cross-Car Fingerprint Validation — BYD M6 vs. Mercedes W177 A200 (`2026-12-29`, `verified`)

Compared `18` native + `4` PWA BYD M6 dumps against the first external tester PWA dump (`Mercedes W177 A200`, 1.33L turbo 4-cyl + 7G-DCT, `26.0 min`, `0` handling events, `0.1 m/s²` Chrome quantization) using `queaseometer fingerprint` on a uniform `40 Hz` resampled grid:

- **Multi-phone frame-drop bug caught & fixed:** External phone reported `59.9 Hz` median `dt` but dropped `32.5%` of frames (`45.3 Hz` effective mean), which stretched raw-index FFT frequencies by `+32%`. Added automatic uniform-time resampling to `src/queaseometer/vibration.py` and `src/queaseometer/fingerprint.py`.
- **Verified cross-car separators (uniform `40 Hz` PWA vs. PWA):**
  - **Corner roll compliance (`|ω_tilt| / |a_h|`, mount-agnostic):** BYD M6 median **`1.88`** (`1.61–2.34`) vs. W177 A200 **`1.39`** (`−26%` less roll per lateral g).
  - **Highway sprung peak (`≥70 km/h`):** BYD M6 **`1.24 Hz`** (`1.11–1.33`) vs. W177 A200 **`1.71–1.73 Hz`** (firmer primary ride).
  - **Highway `10–20 Hz` RMS:** BYD M6 **`0.251–0.280`** vs. W177 A200 **`0.155 m/s²`** (`−42%` calmer expressway isolation; mount damping caveat applies).
  - **Stopped idle `10–20 Hz` RMS:** BYD M6 EV **`0.026–0.030`** vs. W177 A200 ICE **`0.054–0.057 m/s²`** (`+80%` higher), with a `15.4 Hz` peak matching 4-cyl ~900 RPM firing (`30.0 Hz`) aliased against the `45.3 Hz` effective rate (`45.3 − 30.0 = 15.3 Hz`).
- **PWA quantization caveat:** Chrome `0.1 m/s²` step inflates `4–20 Hz` RMS by `+58–66%` vs. native Sensor Logger on the same car; compare high-frequency RMS only within the same capture tier.

## Multi-Drive PWA Field Audit — 8 Drives, ~105 km (`2026-12-31`, `verified`)

Audited `8` consecutive `SM-S938B` BYD M6 PWA drives from Dec 29–30 (`4` Dec 29 re-exports + `4` Dec 30 drives; `~2.5 h`, `~105 km`). Stream stability was clean across all `8/8` trips (`0` handling events, `0` non-monotonic timestamps, steady `58.5–59.5 Hz` Q1→Q4, flat tilt `2.3–2.9°`, `|g| = 9.80–9.81 m/s²`).

- **Android Auto voice assistant causes mid-drive `+40 to +58 dB` mic gain flip (`verified`):** Even with `echoCancellation/noiseSuppression/autoGainControl: false`, Android Chrome / Samsung's audio HAL initially noise-gates steady cabin rumble down to `-89 dBFS` (`700–2,043` `>20 dB` jumps/trip and negative noise-vs-speed slopes of `-1.1` to `-11.6 dB / 10 km/h`). On 3 trips (`12-29_11-02`, `12-30_11-56`, `12-30_16-45`), an identical **`0.3 s` (`4-row`) audio-focus handoff** from Google Voice Assistant via Android Auto reset the HAL into an un-gated raw gain stage locked around `-20 to -24 dBFS` for the rest of the drive (with positive noise-vs-speed slope `+0.42–0.51 dB/10 km/h`). An incoming phone call on `12-29_14-46` produced `7` null mic rows + `paused_background` at trip end (`15:07:55 SGT`, plus a `40.7 s` mic-null block earlier at `14:58:09–14:58:49 SGT`).
  - **Mitigation (`v62`):** Added `detectMicRouteShift()` in `pwa/analysis.js` to flag persistent `≥18 dB` mid-drive floor shifts in Review and Lab as `"Mic route changed mid-drive — dBFS not comparable"`.
- **Underground tunnel cell-tower teleports mask `6–8 min` GPS blackouts (`verified`):** On all 4 long expressway drives (`KPE`/`MCE` tunnel corridor), Chrome `watchPosition` kept emitting coarse cell-tower fallback fixes every `~10 s` with `horizontalAccuracy = 200–1,812 m` and blank `speed`, jumping `749–2,698 m` per fix (`680–1,018 km/h` implied). Raw `Location.csv` row gaps looked like `12–17 s`, masking `358–489 s` true GPS blackouts.
  - **Mitigation (`v62`):** Added `filterAccurateGps()` (`MAX_GPS_PLOT_ACCURACY_M = 100 m`) in `pwa/analysis.js` and `pwa/app.js` to exclude coarse fixes from live map trails, review maps, infra bump attribution, and segment discovery while preserving raw rows in ZIP exports.
- **Road-matched Dec 29 vs. Dec 30 softening (`verified`, cause `unconfirmed`):** Across `69` matched `~110 m` cells (`|Δspeed| ≤ 10 km/h`, avg `73.3` vs. `72.5 km/h`), median vertical RMS dropped `0.5483 → 0.4578 m/s²` (**`−16.5%`**, lower in `60/69` = `87.0%` of cells), with highway `10–20 Hz` down `12–23%`. Likely mount damping/pad, load, or pressure variance; track physical setup changes explicitly in Loadout Epochs.
- **Spiral carpark ramp drove `64%` Puke Load outlier (`verified`):** `12-29_11-02-10` hit `Qmax = 90.5` and `64.0%` Puke Load (vs. `0–25%` on all other drives) during `50 s` of continuous `-19.9` to `-24.1 deg/s` yaw (`-880°` = `~2.45` full revolutions) right after losing GPS.
- **Single-trip roll variance & midday EV idle floor (`verified`):** Same-car `corner_roll` swung `1.61–1.63` (`Balanced roll`) to `2.32–2.34` (`Tall-body roll`) across same-day trips (pool `N ≥ 3–5` trips before locking vehicle traits). Stopped `10–20 Hz` idle floor sat tightly at `0.026 m/s²` in morning/late afternoon (`0.009` on `09:56`) but nearly doubled to `0.042–0.046 m/s²` during midday heat (`11:56`, `14:46`), consistent with heavy A/C compressor / radiator fan load.
- **Recurring corridor milestone (`verified`):** `SEG-04` (`11.6 km` shared corridor) reached `N = 8/8` passes (`baseline_locked_mod_delta_unlocked`), and auto-yaw cleanly recovered a `180°` flipped phone placement (`-173.7°`, `r = 0.522`) on `12-29_14-46-26`.

## Direct Road-Matched Cross-Car Test — BYD Sealion 7 vs. BYD M6 (`2026-12-31`, `verified`)

Compared back-to-back `SM-S938B` PWA drives (`22 min` apart, same `console_rigid` placement, Chrome `0.1 m/s²` quantization, `0` handling events, `0` coarse GPS fixes) on the same Singapore circuit: **BYD Sealion 7** (`queaseometer_2026-12-31_11-10-16.zip`, `12.1 min`, `3.75 km`, `58.5 Hz`) vs. **BYD M6** (`queaseometer_2026-12-31_11-32-30.zip`, `8.8 min`, `3.29 km`, `59.6 Hz`).

- **Matched road coverage:** `4` contiguous same-direction stretches (`3.32 km` total); **`N = 44` speed-matched 50 m SVY21 cells** (`~2.20 km`, `V ≥ 15 km/h`, `|ΔV| ≤ 10 km/h`, mean `46.5` vs. `46.1 km/h`).
- **Vertical suspension isolation (Sealion 7 clearly calmer):**
  - Speed-matched cells (`N = 44`): Vertical RMS **`0.4114` vs. `0.4824 m/s²`** (**`−14.7%`** median, calmer in `31/44` = `70.5%`, `p = 0.0067`); Vertical P95 peaks **`0.8264` vs. `0.9813 m/s²`** (**`−15.8%`**, calmer in `34/44` = `77.3%`, `p = 0.0003`).
  - Urban `15–55 km/h` matched cells (`N = 32`, `41.7` vs. `42.4 km/h`): Vertical RMS **`−16.4%`** (`24/32` cells), VDV-rate **`−15.6%`**.
  - Uniform `40 Hz` Welch PSD (`urban_20_55`, `n = 29` vs. `28` windows): **`torso_4_8Hz` `0.1108` vs. `0.1530 m/s²` (`−27.6%`)**, `chassis_2_4Hz` `0.1212` vs. `0.1441` (`−15.9%`), `tyre_10_20Hz` `0.1909` vs. `0.2220` (`−14.0%`), while `body_float_1_2Hz` was **`0.1942` vs. `0.1619` (`+20.0%`)** — classic softer primary ride isolating `2–20 Hz` harshness.
- **Corner roll & horizontal smoothness:**
  - Mount-agnostic gyro roll compliance (`|ω_tilt| / |a_h|`): Sealion 7 **`1.44 °/s per m/s²`** (`corner_n = 13`), **`−23%`** tighter than BYD M6's multi-trip baseline (`1.88`, range `1.61–2.34`; today's M6 run had `corner_n = 1`).
  - Speed-matched horizontal jerk (`fast_score`): Sealion 7 **`32.7` vs. `42.1`** (**`−22.3%`**, lower in `36/44` = `81.8%`, `p < 0.0001`; `P50 jerk` `1.01` vs. `1.36 m/s³`, `−25.7%`).
- **Why matched QScore looked tied (`40.3` vs. `40.8`) — driving-input confound:** On Stretch 3 (`~565 m`), the Sealion 7 test drive accelerated to `90.5 km/h` (vs. M6 `66.1 km/h`, `2×` horizontal RMS), spiking `slow_score` to `83.0` (`Q = 57.4` vs. `32.1`, `+25.3 Q`). On the longest normal-driving Stretch 1 (`~1.45 km`), Sealion 7 scored **`−7.2 Q`** lower (`37.9` vs. `45.1`).
- **Measurement caveats:** Cabin noise (`dBFS`) is **not comparable** because BYD M6 had a `40.8 dB` mid-drive mic floor shift (`−82.9 dBFS` gated vs. Sealion 7 `−27.6 dBFS` un-gated). Console surface stiffness can also slightly affect `10–20 Hz` coupling; all IMU metrics remain phone-derived proxies (not ISO 2631-1 seat/floor compliance).

## Suspension Low-Pass Transposition & $W_f$ Motion-Sickness Audit (`2026-12-31`, `verified` / `working` / `inconclusive`)

Tested across all `30` unique local ZIPs (`18` native BYD M6, `9` PWA BYD M6, `1` PWA BYD Sealion 7, `1` PWA Mercedes W177 A200 resampled to `45 Hz`, `1` excluded `speed-only` loose-mount dump) using exact ISO 2631-1:1997 $W_f$ frequency weighting (`0.1–0.8 Hz` vertical proxy) and half-open `[fLo, fHi)` FFT bins:

- **Matched-road Sealion 7 vs. BYD M6 (`verified`, `N = 63` speed-matched 50 m SVY21 cells, `43.8` vs. `44.8 km/h`, zero-phase 4th-order IIR):** On the exact same Dec 31 circuit, **Sealion 7** (not BYD M6) acted as the lower-cutoff filter — cutting `2–20 Hz` harshness by **`−21.5%`** (`0.2001` vs. `0.2550 m/s²`, `p < 0.0001`) and shifting energy into **`1–2 Hz` comfort float (`+23.9%`, `p = 0.0022`)**, **without** statistically significant leakage into the **`0.1–0.5 Hz` $W_f$ core (`+9.2%`, `p = 0.801`)**.
- **Expressway BYD M6 vs. Mercedes W177 A200 (`working`, PWA vs. PWA, `W = 142` vs. `W = 30`, unmatched route):** BYD M6's lower sprung resonance (`1.27 Hz` vs. A200 `1.75 Hz`) produced **`+30%` higher `0.1–0.5 Hz`** (`0.0956` vs. `0.0733 m/s²`) and **`+34%` higher $W_f$ proxy** (`0.0684` vs. `0.0512 m/s²`) at `≥70 km/h`, while A200 kept more energy in `1.6–2.0 Hz` (`0.212` vs. `0.133–0.147 m/s²`).
- **BYD M6 Solo vs. Family load (`inconclusive`, `n = 1` confirmed urban-only Family drive):** Unmatched and `N = 31` road-matched checks showed no significant downward shift (`p = 0.15`); a ~10% mass increase shifts $f_n = \frac{1}{2\pi}\sqrt{k/m}$ by only ~4–5% (`~0.06 Hz`), requiring paired same-loop expressway runs.
- **DSP bugs caught & fixed (`v77`):** Unfiltered `100 Hz → 40 Hz` linear resampling folded `20–45 Hz` road texture into `8–20 Hz` (`0.2369 → 0.3550 m/s²`), and `buzz_moving` (`hfRms >= 0.45`) false-triggered 50–90 times/drive on normal road texture. Added zero-phase Butterworth anti-aliasing LPF before downsampling (`pwa/analysis.js`, `src/queaseometer/vibration.py`) and tightened `buzz_moving` (`hfRms >= 0.90`, `maxDa >= 1.4`, `hf/lf >= 6.0`, `maxOmega < 0.20`).
